import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { periodToInstants } from "@/domain/dates";
import { audit } from "../audit";
import { requireAny, requirePerm, type Ctx } from "../context";
import { withUser, type Tx } from "../db/client";
import {
  containerMovements,
  customers,
  orders,
  productVariants,
  products,
  stockCountLines,
  stockCounts,
  stockMovements,
  users,
} from "../db/schema";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { once, pageParams, parseInput, zText, q } from "./common";

export interface MovementInput {
  variantId: string;
  kind: string;
  physicalDelta?: number;
  reservedDelta?: number;
  orderId?: string | null;
  orderItemId?: string | null;
  countId?: string | null;
  consignmentEventId?: string | null;
  reason?: string | null;
  idempotencyKey?: string | null;
}

/** Lança no livro de estoque (inserção apenas; saldo = soma do livro). */
export async function postMovement(tx: Tx, userId: string, m: MovementInput) {
  await tx.insert(stockMovements).values({
    variantId: m.variantId,
    kind: m.kind,
    physicalDelta: m.physicalDelta ?? 0,
    reservedDelta: m.reservedDelta ?? 0,
    orderId: m.orderId ?? null,
    orderItemId: m.orderItemId ?? null,
    countId: m.countId ?? null,
    consignmentEventId: m.consignmentEventId ?? null,
    reason: m.reason ?? null,
    userId,
    idempotencyKey: m.idempotencyKey ?? null,
  });
}

/** Saldo reservado em aberto por item de pedido (reservas − liberações). */
export async function reservedForOrderItem(tx: Tx, orderItemId: string): Promise<number> {
  const [r] = await tx
    .select({ n: sql<number>`coalesce(sum(${stockMovements.reservedDelta}),0)::int` })
    .from(stockMovements)
    .where(eq(stockMovements.orderItemId, orderItemId));
  return r?.n ?? 0;
}

export async function balancesTx(tx: Tx, variantIds?: string[]) {
  const rows = await tx
    .select({
      variantId: productVariants.id,
      productId: products.id,
      brand: products.brand,
      productName: products.name,
      beerType: products.beerType,
      liters: productVariants.liters,
      status: productVariants.status,
      physical: sql<number>`coalesce((select sum(m.physical_delta) from app.stock_movements m where m.variant_id = ${q(productVariants.id)}),0)::int`,
      reserved: sql<number>`coalesce((select sum(m.reserved_delta) from app.stock_movements m where m.variant_id = ${q(productVariants.id)}),0)::int`,
      atCustomers: sql<number>`coalesce((select sum(c.delivered - c.consumed - c.returned_ok - c.returned_loss) from app.consignment_lines c where c.variant_id = ${q(productVariants.id)}),0)::int`,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(variantIds ? inArray(productVariants.id, variantIds) : undefined)
    .orderBy(asc(products.brand), asc(products.name), asc(productVariants.liters));
  return rows.map((r) => ({ ...r, available: r.physical - r.reserved, pendingDispatch: r.reserved, negative: r.physical < 0 || r.physical - r.reserved < 0 }));
}

export async function stockBalances(ctx: Ctx) {
  requireAny(ctx, ["stock.view", "orders.view"]);
  return withUser(ctx.user.id, (tx) => balancesTx(tx));
}

/** Ocorrências de estoque negativo vinculadas aos pedidos que as causaram. */
export async function negativeStockPending(ctx: Ctx) {
  requireAny(ctx, ["stock.view", "orders.view"]);
  return withUser(ctx.user.id, async (tx) => {
    const bal = (await balancesTx(tx)).filter((b) => b.negative);
    if (bal.length === 0) return [];
    const orderRows = await tx
      .select({ variantId: stockMovements.variantId, orderId: orders.id, number: orders.number, status: orders.status })
      .from(stockMovements)
      .innerJoin(orders, eq(orders.id, stockMovements.orderId))
      .where(and(inArray(stockMovements.variantId, bal.map((b) => b.variantId)), inArray(orders.status, ["confirmed", "dispatched", "delivered"])))
      .groupBy(stockMovements.variantId, orders.id);
    return bal.map((b) => ({ ...b, orders: orderRows.filter((o) => o.variantId === b.variantId) }));
  });
}

export interface LedgerFilters {
  variantId?: string;
  kind?: string;
  from?: string;
  to?: string;
  orderId?: string;
  page?: number;
}

export async function stockLedger(ctx: Ctx, f: LedgerFilters) {
  requirePerm(ctx, "stock.view");
  const { page, pageSize, offset } = pageParams(f.page, 50);
  return withUser(ctx.user.id, async (tx) => {
    const conds = [];
    if (f.variantId) conds.push(eq(stockMovements.variantId, f.variantId));
    if (f.kind) conds.push(eq(stockMovements.kind, f.kind));
    if (f.orderId) conds.push(eq(stockMovements.orderId, f.orderId));
    if (f.from && f.to) {
      const p = periodToInstants(f.from, f.to);
      conds.push(gte(stockMovements.occurredAt, p.start), lte(stockMovements.occurredAt, p.end));
    }
    const where = conds.length ? and(...conds) : undefined;
    const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(stockMovements).where(where);
    const rows = await tx
      .select({
        m: stockMovements,
        brand: products.brand,
        productName: products.name,
        liters: productVariants.liters,
        userName: users.name,
        orderNumber: orders.number,
      })
      .from(stockMovements)
      .innerJoin(productVariants, eq(productVariants.id, stockMovements.variantId))
      .innerJoin(products, eq(products.id, productVariants.productId))
      .leftJoin(users, eq(users.id, stockMovements.userId))
      .leftJoin(orders, eq(orders.id, stockMovements.orderId))
      .where(where)
      .orderBy(desc(stockMovements.occurredAt))
      .limit(pageSize)
      .offset(offset);
    return { rows, total, page, pageSize };
  });
}

const manualSchema = z.object({
  variantId: z.string().uuid("Selecione o produto"),
  kind: z.enum(["entry", "loss", "damage", "return_ok", "adjustment"]),
  quantity: z.number().int().refine((n) => n !== 0, "Quantidade não pode ser zero"),
  reason: zText(300).min(3, "Informe o motivo"),
  idempotencyKey: z.string().optional().nullable(),
});

/** Movimentação manual auditada. Ajustes exigem permissão de aprovação. */
export async function manualMovement(ctx: Ctx, input: unknown) {
  const d = parseInput(manualSchema, input);
  if (d.kind === "adjustment") requirePerm(ctx, "stock.approve");
  else requirePerm(ctx, "stock.move");
  if (d.kind !== "adjustment" && d.quantity < 0) throw new ValidationError("Informe quantidade positiva.", { quantity: "Use valor positivo" });
  const delta = d.kind === "entry" || d.kind === "return_ok" ? d.quantity : d.kind === "adjustment" ? d.quantity : -d.quantity;
  return withUser(ctx.user.id, async (tx) => {
    const { replayed } = await once(tx, d.idempotencyKey, "stock.manual", ctx.user.id, async () => {
      await postMovement(tx, ctx.user.id, { variantId: d.variantId, kind: d.kind, physicalDelta: delta, reason: d.reason });
      await audit(tx, ctx, { action: `stock.${d.kind}`, entity: "product_variants", entityId: d.variantId, reason: d.reason, data: { delta } });
      return true;
    });
    return { replayed };
  });
}

export async function containerBalances(ctx: Ctx) {
  requireAny(ctx, ["stock.view", "customers.view"]);
  return withUser(ctx.user.id, async (tx) => {
    const rows = await tx
      .select({ customerId: containerMovements.customerId, name: customers.name, liters: containerMovements.liters, qty: sql<number>`sum(${containerMovements.quantity})::int` })
      .from(containerMovements)
      .leftJoin(customers, eq(customers.id, containerMovements.customerId))
      .groupBy(containerMovements.customerId, customers.name, containerMovements.liters)
      .orderBy(asc(customers.name));
    return rows.filter((r) => r.qty !== 0);
  });
}

// ─── Contagem semanal ───

export async function listCounts(ctx: Ctx) {
  requirePerm(ctx, "stock.view");
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({ c: stockCounts, openedByName: users.name })
      .from(stockCounts)
      .leftJoin(users, eq(users.id, stockCounts.openedBy))
      .orderBy(desc(stockCounts.number))
      .limit(100),
  );
}

async function physicalAt(tx: Tx, variantId: string, at: Date): Promise<number> {
  const [r] = await tx
    .select({ n: sql<number>`coalesce(sum(${stockMovements.physicalDelta}),0)::int` })
    .from(stockMovements)
    .where(and(eq(stockMovements.variantId, variantId), lte(stockMovements.occurredAt, at)));
  return r?.n ?? 0;
}

/** Abre contagem com saldo de referência no horário de corte. */
export async function openCount(ctx: Ctx, input: { cutoffAt?: string | null; notes?: string }) {
  requirePerm(ctx, "stock.count");
  const cutoff = input.cutoffAt ? new Date(input.cutoffAt) : new Date();
  if (Number.isNaN(cutoff.getTime())) throw new ValidationError("Horário de corte inválido", { cutoffAt: "Inválido" });
  return withUser(ctx.user.id, async (tx) => {
    const [open] = await tx.select({ id: stockCounts.id }).from(stockCounts).where(inArray(stockCounts.status, ["open", "review"]));
    if (open) throw new ConflictError("Já existe uma contagem em andamento. Conclua ou cancele antes de abrir outra.");
    const [c] = await tx.insert(stockCounts).values({ cutoffAt: cutoff, notes: input.notes ?? "", openedBy: ctx.user.id }).returning({ id: stockCounts.id });
    const vars = await tx.select({ id: productVariants.id }).from(productVariants).where(eq(productVariants.status, "active"));
    for (const v of vars) {
      await tx.insert(stockCountLines).values({ countId: c.id, variantId: v.id, referenceQty: await physicalAt(tx, v.id, cutoff) });
    }
    await audit(tx, ctx, { action: "stock_count.open", entity: "stock_counts", entityId: c.id, data: { cutoff: cutoff.toISOString() } });
    return c.id;
  });
}

export async function getCount(ctx: Ctx, id: string) {
  requirePerm(ctx, "stock.view");
  return withUser(ctx.user.id, async (tx) => {
    const [c] = await tx.select().from(stockCounts).where(eq(stockCounts.id, id));
    if (!c) throw new NotFoundError();
    const lines = await tx
      .select({ l: stockCountLines, brand: products.brand, productName: products.name, liters: productVariants.liters })
      .from(stockCountLines)
      .innerJoin(productVariants, eq(productVariants.id, stockCountLines.variantId))
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(eq(stockCountLines.countId, id))
      .orderBy(asc(products.brand), asc(products.name), asc(productVariants.liters));
    // Movimentações ocorridas após o corte (tratadas fora da divergência).
    const after = await tx
      .select({ variantId: stockMovements.variantId, n: sql<number>`sum(${stockMovements.physicalDelta})::int` })
      .from(stockMovements)
      .where(and(sql`${stockMovements.occurredAt} > ${c.cutoffAt}`, sql`${stockMovements.kind} <> 'count_adjustment' or ${stockMovements.countId} <> ${id}`))
      .groupBy(stockMovements.variantId);
    return {
      count: c,
      lines: lines.map((r) => ({
        ...r.l,
        brand: r.brand,
        productName: r.productName,
        liters: r.liters,
        divergence: r.l.countedQty === null ? null : r.l.countedQty - r.l.referenceQty,
        movedAfterCutoff: after.find((a) => a.variantId === r.l.variantId)?.n ?? 0,
      })),
    };
  });
}

export async function recordCountLines(ctx: Ctx, countId: string, lines: { id: string; countedQty: number | null; justification?: string }[]) {
  requirePerm(ctx, "stock.count");
  return withUser(ctx.user.id, async (tx) => {
    const [c] = await tx.select().from(stockCounts).where(eq(stockCounts.id, countId)).for("update");
    if (!c) throw new NotFoundError();
    if (c.status !== "open" && c.status !== "review") throw new ConflictError("Contagem já encerrada.");
    for (const l of lines) {
      if (l.countedQty !== null && (!Number.isInteger(l.countedQty) || l.countedQty < 0)) throw new ValidationError("Quantidade contada inválida");
      await tx
        .update(stockCountLines)
        .set({ countedQty: l.countedQty, justification: l.justification ?? "", countedBy: ctx.user.id, countedAt: new Date() })
        .where(and(eq(stockCountLines.id, l.id), eq(stockCountLines.countId, countId)));
    }
  });
}

export async function submitCount(ctx: Ctx, countId: string) {
  requirePerm(ctx, "stock.count");
  return withUser(ctx.user.id, async (tx) => {
    const [c] = await tx.select().from(stockCounts).where(eq(stockCounts.id, countId)).for("update");
    if (!c || c.status !== "open") throw new ConflictError("Contagem não está aberta.");
    const lines = await tx.select().from(stockCountLines).where(eq(stockCountLines.countId, countId));
    const missing = lines.filter((l) => l.countedQty === null).length;
    if (missing) throw new ValidationError(`${missing} item(ns) sem contagem.`);
    const noJust = lines.filter((l) => l.countedQty !== l.referenceQty && !l.justification.trim()).length;
    if (noJust) throw new ValidationError(`${noJust} divergência(s) sem justificativa.`);
    await tx.update(stockCounts).set({ status: "review", submittedAt: new Date(), submittedBy: ctx.user.id, version: c.version + 1 }).where(eq(stockCounts.id, countId));
    await audit(tx, ctx, { action: "stock_count.submit", entity: "stock_counts", entityId: countId });
  });
}

/**
 * Aprova a contagem: ajuste = contado − referência no corte. Movimentações
 * posteriores ao corte permanecem no livro. Aprovação repetida não duplica
 * (status bloqueado + índice único por contagem/variante).
 */
export async function approveCount(ctx: Ctx, countId: string) {
  requirePerm(ctx, "stock.approve");
  return withUser(ctx.user.id, async (tx) => {
    const [c] = await tx.select().from(stockCounts).where(eq(stockCounts.id, countId)).for("update");
    if (!c) throw new NotFoundError();
    if (c.status === "approved") return { adjustments: 0, alreadyApproved: true };
    if (c.status !== "review") throw new ConflictError("A contagem precisa estar em revisão para aprovação.");
    const lines = await tx.select().from(stockCountLines).where(eq(stockCountLines.countId, countId));
    let adjustments = 0;
    for (const l of lines) {
      const adj = (l.countedQty ?? l.referenceQty) - l.referenceQty;
      await tx.update(stockCountLines).set({ adjustmentQty: adj }).where(eq(stockCountLines.id, l.id));
      if (adj === 0) continue;
      await tx
        .insert(stockMovements)
        .values({ variantId: l.variantId, kind: "count_adjustment", physicalDelta: adj, countId, reason: `Contagem #${c.number}: ${l.justification}`, userId: ctx.user.id, idempotencyKey: `count:${countId}:${l.variantId}` })
        .onConflictDoNothing();
      adjustments++;
    }
    await tx.update(stockCounts).set({ status: "approved", approvedAt: new Date(), approvedBy: ctx.user.id, version: c.version + 1 }).where(eq(stockCounts.id, countId));
    await audit(tx, ctx, { action: "stock_count.approve", entity: "stock_counts", entityId: countId, data: { adjustments } });
    return { adjustments, alreadyApproved: false };
  });
}

export async function cancelCount(ctx: Ctx, countId: string, reason: string) {
  requirePerm(ctx, "stock.approve");
  if (!reason?.trim()) throw new ValidationError("Informe o motivo", { reason: "Obrigatório" });
  return withUser(ctx.user.id, async (tx) => {
    const [c] = await tx.select().from(stockCounts).where(eq(stockCounts.id, countId)).for("update");
    if (!c || c.status === "approved") throw new ConflictError("Contagem aprovada não pode ser cancelada.");
    await tx.update(stockCounts).set({ status: "cancelled" }).where(eq(stockCounts.id, countId));
    await audit(tx, ctx, { action: "stock_count.cancel", entity: "stock_counts", entityId: countId, reason });
  });
}

