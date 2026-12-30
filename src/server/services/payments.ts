import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { addDays, todayISO } from "@/domain/dates";
import { allocatePayment, simulateCredit, simulateDebit } from "@/domain/payments";
import { audit } from "../audit";
import { requirePerm, type Ctx } from "../context";
import { withUser, type Tx } from "../db/client";
import { cardReceivables, cashMovements, charges, financialAccounts, orders, paymentAllocations, payments } from "../db/schema";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { loadSettings, once, parseInput, zText } from "./common";
import { openChargesForUpdate, orderFinance } from "./ledger";

const paymentSchema = z.object({
  orderId: z.string().uuid(),
  amountCents: z.number().int().positive("Informe o valor recebido").max(1_000_000_000),
  method: z.enum(["pix", "cash", "debit", "credit", "boleto", "transfer"]),
  accountId: z.string().uuid("Selecione a conta"),
  receivedOn: z.string(),
  reference: zText(120).optional().default(""),
  notes: zText(300).optional().default(""),
  installments: z.number().int().min(1).max(24).optional().default(1),
  /** Prioriza a alocação à cobrança desta linha de consignação. */
  consignmentLineId: z.string().uuid().optional().nullable(),
  chargeId: z.string().uuid().optional().nullable(),
  idempotencyKey: z.string().min(8, "Chave de operação ausente"),
});

export type PaymentInput = z.input<typeof paymentSchema>;

/**
 * Registra um recebimento real. Aloca às cobranças em aberto (preferida primeiro),
 * gera movimento de caixa (ou recebível da operadora no cartão) e guarda excedente.
 * Idempotente pela chave da operação (duplo clique/reenvio geram um único lançamento).
 */
export async function registerPayment(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "finance.payment_register");
  const d = parseInput(paymentSchema, input);
  if (d.receivedOn > todayISO()) throw new ValidationError("Data de recebimento no futuro.", { receivedOn: "Data inválida" });
  return withUser(ctx.user.id, async (tx) => registerPaymentTx(tx, ctx, d));
}

async function registerPaymentTx(tx: Tx, ctx: Ctx, d: z.output<typeof paymentSchema>) {
  const [existing] = await tx.select().from(payments).where(eq(payments.idempotencyKey, d.idempotencyKey));
  if (existing) return { paymentId: existing.id, replayed: true };
  const [o] = await tx.select().from(orders).where(eq(orders.id, d.orderId)).for("update");
  if (!o) throw new NotFoundError("Pedido não encontrado");
  if (o.status === "draft") throw new ConflictError("Confirme o pedido antes de registrar recebimentos.");
  const [acc] = await tx.select().from(financialAccounts).where(eq(financialAccounts.id, d.accountId));
  if (!acc || !acc.active) throw new ValidationError("Conta inválida", { accountId: "Selecione uma conta ativa" });
  const settings = await loadSettings(tx);

  const open = await openChargesForUpdate(tx, d.orderId);
  let preferred = d.chargeId ?? null;
  if (!preferred && d.consignmentLineId) preferred = open.find((c) => c.consignmentLineId === d.consignmentLineId)?.id ?? null;
  const preferredList = d.consignmentLineId ? open.filter((c) => c.consignmentLineId === d.consignmentLineId) : [];
  // Recebimento feito na consignação aloca primeiro às cobranças daquela linha.
  const targets = d.consignmentLineId
    ? [...preferredList, ...open.filter((c) => c.consignmentLineId !== d.consignmentLineId)]
    : open;
  const { allocations, excessCents } = allocatePayment(
    d.amountCents,
    targets.map((c, i) => ({ chargeId: c.id, openCents: c.openCents, dueDate: d.consignmentLineId && i < preferredList.length ? "0000" : c.dueDate })),
    preferred,
  );

  let feeCents: number | null = null;
  let netExpectedCents: number | null = null;
  let interestCents = 0;
  if (d.method === "credit") {
    const sim = simulateCredit(d.amountCents, d.installments, settings.creditPolicy);
    feeCents = sim.feeCents === null ? null : Math.round((d.amountCents * (sim.feeBps ?? 0)) / 10000);
    netExpectedCents = feeCents === null ? null : d.amountCents - feeCents;
    interestCents = 0; // valor informado é o principal; juros ao cliente vão na própria máquina
  } else if (d.method === "debit") {
    const deb = simulateDebit(d.amountCents, settings.creditPolicy);
    feeCents = deb.feeCents;
    netExpectedCents = deb.netExpectedCents;
  }

  const inserted = await tx
    .insert(payments)
    .values({
      orderId: d.orderId,
      customerId: o.customerId,
      amountCents: d.amountCents,
      method: d.method,
      accountId: d.accountId,
      receivedOn: d.receivedOn,
      reference: d.reference,
      notes: d.notes,
      installments: d.method === "credit" ? d.installments : 1,
      interestCents,
      feeCents,
      netExpectedCents,
      excessCents,
      userId: ctx.user.id,
      idempotencyKey: d.idempotencyKey,
    })
    .onConflictDoNothing({ target: payments.idempotencyKey })
    .returning({ id: payments.id });
  if (inserted.length === 0) {
    const [again] = await tx.select({ id: payments.id }).from(payments).where(eq(payments.idempotencyKey, d.idempotencyKey));
    return { paymentId: again.id, replayed: true };
  }
  const paymentId = inserted[0].id;
  for (const a of allocations) await tx.insert(paymentAllocations).values({ paymentId, chargeId: a.chargeId, amountCents: a.amountCents });

  if (d.method === "credit" || d.method === "debit") {
    const days = d.method === "credit" ? settings.creditPolicy.settlementDaysCredit : settings.creditPolicy.settlementDaysDebit;
    await tx.insert(cardReceivables).values({
      paymentId,
      grossCents: d.amountCents,
      feeCents: feeCents ?? 0,
      netCents: netExpectedCents ?? d.amountCents,
      expectedDate: addDays(d.receivedOn, days),
    });
  } else {
    await tx.insert(cashMovements).values({ accountId: d.accountId, direction: "in", amountCents: d.amountCents, occurredOn: d.receivedOn, kind: "payment", paymentId, description: `Recebimento pedido #${o.number}`, createdBy: ctx.user.id });
  }
  await audit(tx, ctx, {
    action: "payment.register",
    entity: "payments",
    entityId: paymentId,
    data: { orderId: d.orderId, amountCents: d.amountCents, method: d.method, excessCents, allocations: allocations.length },
  });
  return { paymentId, replayed: false, excessCents };
}

/** Estorno autorizado: preserva o original e cria lançamento negativo vinculado. */
export async function reversePayment(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "finance.payment_reverse");
  const d = parseInput(z.object({ paymentId: z.string().uuid(), reason: zText(300).min(3, "Informe o motivo do estorno"), idempotencyKey: z.string().optional().nullable() }), input);
  return withUser(ctx.user.id, async (tx) => {
    const { result } = await once(tx, d.idempotencyKey, "payment.reverse", ctx.user.id, async () => {
      const [p] = await tx.select().from(payments).where(eq(payments.id, d.paymentId)).for("update");
      if (!p) throw new NotFoundError("Recebimento não encontrado");
      if (p.status === "reversed") return { reversalId: null, already: true };
      if (p.status !== "valid") throw new ConflictError("Somente recebimentos válidos podem ser estornados.");
      const today = todayISO();
      const [rev] = await tx
        .insert(payments)
        .values({ orderId: p.orderId, customerId: p.customerId, amountCents: -p.amountCents, method: p.method, accountId: p.accountId, receivedOn: today, reference: `Estorno de ${p.reference || p.id.slice(0, 8)}`, status: "reversal", reversalOfId: p.id, reversalReason: d.reason, userId: ctx.user.id })
        .returning({ id: payments.id });
      const allocs = await tx.select().from(paymentAllocations).where(eq(paymentAllocations.paymentId, p.id));
      for (const a of allocs) await tx.insert(paymentAllocations).values({ paymentId: rev.id, chargeId: a.chargeId, amountCents: -a.amountCents });
      await tx.update(payments).set({ status: "reversed", reversalReason: d.reason }).where(eq(payments.id, p.id));
      const [rec] = await tx.select().from(cardReceivables).where(eq(cardReceivables.paymentId, p.id)).for("update");
      if (rec && rec.status === "pending") {
        await tx.update(cardReceivables).set({ status: "reversed" }).where(eq(cardReceivables.id, rec.id));
      } else {
        const accountId = rec?.settlementAccountId ?? p.accountId;
        const amount = rec ? (rec.settledNetCents ?? rec.netCents) : p.amountCents;
        await tx.insert(cashMovements).values({ accountId, direction: "out", amountCents: amount, occurredOn: today, kind: "reversal", paymentId: rev.id, description: `Estorno: ${d.reason}`, createdBy: ctx.user.id });
      }
      await audit(tx, ctx, { action: "payment.reverse", entity: "payments", entityId: p.id, reason: d.reason, data: { amountCents: p.amountCents, orderId: p.orderId } });
      return { reversalId: rev.id, already: false };
    });
    return result;
  });
}

export async function settleCardReceivable(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "finance.payment_register");
  const d = parseInput(
    z.object({ receivableId: z.string().uuid(), settledOn: z.string(), netCents: z.number().int().positive(), accountId: z.string().uuid() }),
    input,
  );
  return withUser(ctx.user.id, async (tx) => {
    const [r] = await tx.select().from(cardReceivables).where(eq(cardReceivables.id, d.receivableId)).for("update");
    if (!r) throw new NotFoundError();
    if (r.status !== "pending") throw new ConflictError("Recebível já liquidado ou estornado.");
    await tx.update(cardReceivables).set({ status: "settled", settledOn: d.settledOn, settledNetCents: d.netCents, settlementAccountId: d.accountId }).where(eq(cardReceivables.id, r.id));
    await tx.insert(cashMovements).values({ accountId: d.accountId, direction: "in", amountCents: d.netCents, occurredOn: d.settledOn, kind: "card_settlement", receivableId: r.id, paymentId: r.paymentId, description: "Liquidação da operadora", createdBy: ctx.user.id });
    await audit(tx, ctx, { action: "card.settle", entity: "card_receivables", entityId: r.id, data: { expected: r.netCents, settled: d.netCents } });
  });
}

/** Painel financeiro do pedido: cobranças, recebimentos e saldo calculados das mesmas origens. */
export async function orderPayments(ctx: Ctx, orderId: string) {
  requirePerm(ctx, "orders.view");
  return withUser(ctx.user.id, async (tx) => {
    const fin = await orderFinance(tx, orderId);
    const list = await tx
      .select({ p: payments, accountName: financialAccounts.name, receivableStatus: cardReceivables.status })
      .from(payments)
      .innerJoin(financialAccounts, eq(financialAccounts.id, payments.accountId))
      .leftJoin(cardReceivables, eq(cardReceivables.paymentId, payments.id))
      .where(eq(payments.orderId, orderId))
      .orderBy(desc(payments.createdAt));
    const allocs = await tx
      .select({ paymentId: paymentAllocations.paymentId, chargeId: paymentAllocations.chargeId, amountCents: paymentAllocations.amountCents, description: charges.description })
      .from(paymentAllocations)
      .innerJoin(charges, eq(charges.id, paymentAllocations.chargeId))
      .where(and(eq(charges.orderId, orderId)));
    return {
      ...fin,
      payments: list.map((r) => ({ ...r.p, accountName: r.accountName, receivableStatus: r.receivableStatus, allocations: allocs.filter((a) => a.paymentId === r.p.id) })),
    };
  });
}

export async function defaultAccountFor(ctx: Ctx, method: string) {
  return withUser(ctx.user.id, async (tx) => {
    const [a] = await tx.select({ id: financialAccounts.id }).from(financialAccounts).where(and(eq(financialAccounts.active, true), sql`${method} = any(${financialAccounts.isDefaultFor})`));
    return a?.id ?? null;
  });
}

const METHODS = ["pix", "cash", "debit", "credit", "boleto", "transfer"] as const;

/**
 * Atalho da lista de pedidos: "Marcar pago" registra um recebimento do saldo em
 * aberto, hoje, na forma de pagamento prevista no pedido e na conta padrão dela.
 */
export async function markOrderPaid(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "finance.payment_register");
  const d = parseInput(z.object({ orderId: z.string().uuid(), idempotencyKey: z.string().min(8) }), input);
  return withUser(ctx.user.id, async (tx) => {
    const [o] = await tx.select({ status: orders.status, plan: orders.paymentPlan }).from(orders).where(eq(orders.id, d.orderId));
    if (!o) throw new NotFoundError("Pedido não encontrado");
    if (o.status === "draft" || o.status === "cancelled") throw new ConflictError("Só pedidos confirmados podem ser marcados como pagos.");
    const fin = await orderFinance(tx, d.orderId);
    if (fin.openCents <= 0) return { paymentId: null, already: true };
    const first = ((o.plan ?? []) as { method?: string; installments?: number }[])[0];
    const method = (METHODS as readonly string[]).includes(first?.method ?? "") ? (first!.method as (typeof METHODS)[number]) : "pix";
    const [def] = await tx.select({ id: financialAccounts.id }).from(financialAccounts).where(and(eq(financialAccounts.active, true), sql`${method} = any(${financialAccounts.isDefaultFor})`));
    const [any] = def ? [def] : await tx.select({ id: financialAccounts.id }).from(financialAccounts).where(eq(financialAccounts.active, true)).orderBy(financialAccounts.name).limit(1);
    if (!any) throw new ValidationError("Cadastre uma conta em Finanças antes de marcar pedidos como pagos.");
    const p = parseInput(paymentSchema, {
      orderId: d.orderId,
      amountCents: fin.openCents,
      method,
      accountId: any.id,
      receivedOn: todayISO(),
      reference: "Marcado como pago na lista de pedidos",
      installments: method === "credit" ? (first?.installments ?? 1) : 1,
      idempotencyKey: d.idempotencyKey,
    });
    return registerPaymentTx(tx, ctx, p);
  });
}

/** "Marcar em aberto": estorna os recebimentos válidos do pedido (ficam no histórico). */
export async function markOrderOpen(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "finance.payment_reverse");
  const d = parseInput(z.object({ orderId: z.string().uuid() }), input);
  const list = await withUser(ctx.user.id, (tx) =>
    tx.select({ id: payments.id }).from(payments).where(and(eq(payments.orderId, d.orderId), eq(payments.status, "valid"))),
  );
  for (const p of list) await reversePayment(ctx, { paymentId: p.id, reason: "Pedido marcado como em aberto na lista de pedidos" });
  return { reversed: list.length };
}
