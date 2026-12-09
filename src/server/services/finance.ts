import { and, asc, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { todayISO } from "@/domain/dates";
import { audit } from "../audit";
import { requirePerm, type Ctx } from "../context";
import { withUser } from "../db/client";
import {
  cardReceivables,
  cashMovements,
  cogsEntries,
  revenueEntries,
  charges,
  customers,
  expenses,
  financeCategories,
  financialAccounts,
  orders,
  payments,
  transfers,
} from "../db/schema";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { once, pageParams, parseInput, zCents, zText, q } from "./common";

/** Saldo por conta = saldo inicial + entradas − saídas (inclui transferências). */
export async function accountBalances(ctx: Ctx) {
  requirePerm(ctx, "finance.view");
  return withUser(ctx.user.id, async (tx) => {
    const rows = await tx
      .select({
        a: financialAccounts,
        inflow: sql<number>`coalesce((select sum(m.amount_cents) from app.cash_movements m where m.account_id = ${q(financialAccounts.id)} and m.direction = 'in'),0)::int`,
        outflow: sql<number>`coalesce((select sum(m.amount_cents) from app.cash_movements m where m.account_id = ${q(financialAccounts.id)} and m.direction = 'out'),0)::int`,
      })
      .from(financialAccounts)
      .orderBy(asc(financialAccounts.name));
    return rows.map((r) => ({ ...r.a, balanceCents: r.a.openingBalanceCents + r.inflow - r.outflow }));
  });
}

export interface CashFilters {
  from?: string;
  to?: string;
  accountId?: string;
  categoryId?: string;
  kind?: string;
  page?: number;
}

/** Fluxo de caixa realizado. Transferências aparecem mas não contam como receita/despesa. */
export async function cashFlow(ctx: Ctx, f: CashFilters) {
  requirePerm(ctx, "finance.view");
  const { page, pageSize, offset } = pageParams(f.page, 50);
  return withUser(ctx.user.id, async (tx) => {
    const conds = [];
    if (f.from) conds.push(gte(cashMovements.occurredOn, f.from));
    if (f.to) conds.push(lte(cashMovements.occurredOn, f.to));
    if (f.accountId) conds.push(eq(cashMovements.accountId, f.accountId));
    if (f.categoryId) conds.push(eq(cashMovements.categoryId, f.categoryId));
    if (f.kind) conds.push(eq(cashMovements.kind, f.kind));
    const where = conds.length ? and(...conds) : undefined;
    const [tot] = await tx
      .select({
        total: sql<number>`count(*)::int`,
        inflow: sql<number>`coalesce(sum(case when ${cashMovements.direction}='in' and ${cashMovements.kind} <> 'transfer' then ${cashMovements.amountCents} end),0)::int`,
        outflow: sql<number>`coalesce(sum(case when ${cashMovements.direction}='out' and ${cashMovements.kind} <> 'transfer' then ${cashMovements.amountCents} end),0)::int`,
      })
      .from(cashMovements)
      .where(where);
    const rows = await tx
      .select({ m: cashMovements, accountName: financialAccounts.name, categoryName: financeCategories.name, orderNumber: orders.number, method: payments.method })
      .from(cashMovements)
      .innerJoin(financialAccounts, eq(financialAccounts.id, cashMovements.accountId))
      .leftJoin(financeCategories, eq(financeCategories.id, cashMovements.categoryId))
      .leftJoin(payments, eq(payments.id, cashMovements.paymentId))
      .leftJoin(orders, eq(orders.id, payments.orderId))
      .where(where)
      .orderBy(desc(cashMovements.occurredOn), desc(cashMovements.createdAt))
      .limit(pageSize)
      .offset(offset);
    return { rows, total: tot.total, inflowCents: tot.inflow, outflowCents: tot.outflow, page, pageSize };
  });
}

export interface ReceivableFilters {
  from?: string;
  to?: string;
  dateBase?: "due" | "competence";
  status?: "open" | "overdue" | "paid" | "all";
  customerId?: string;
  kind?: string;
  page?: number;
}

/** Contas a receber: cobranças (pedido e consignação) com saldo derivado das alocações. */
export async function receivables(ctx: Ctx, f: ReceivableFilters) {
  requirePerm(ctx, "finance.view");
  const { page, pageSize, offset } = pageParams(f.page, 50);
  const today = todayISO();
  return withUser(ctx.user.id, async (tx) => {
    const paid = sql<number>`coalesce((select sum(pa.amount_cents) from app.payment_allocations pa where pa.charge_id = ${q(charges.id)}),0)::int`;
    const dateCol = f.dateBase === "competence" ? charges.competenceDate : charges.dueDate;
    const conds = [isNull(charges.cancelledAt)];
    if (f.from) conds.push(gte(dateCol, f.from));
    if (f.to) conds.push(lte(dateCol, f.to));
    if (f.customerId) conds.push(eq(charges.customerId, f.customerId));
    if (f.kind) conds.push(eq(charges.kind, f.kind));
    if (f.status === "open" || !f.status) conds.push(sql`${paid} < ${charges.amountCents}`);
    if (f.status === "overdue") conds.push(sql`${paid} < ${charges.amountCents} and ${charges.dueDate} < ${today}`);
    if (f.status === "paid") conds.push(sql`${paid} >= ${charges.amountCents}`);
    const where = and(...conds);
    const [tot] = await tx
      .select({ total: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${charges.amountCents}),0)::int`, paid: sql<number>`coalesce(sum(${paid}),0)::int` })
      .from(charges)
      .where(where);
    const rows = await tx
      .select({ c: charges, paidCents: paid, orderNumber: orders.number, customerName: customers.name })
      .from(charges)
      .leftJoin(orders, eq(orders.id, charges.orderId))
      .leftJoin(customers, eq(customers.id, charges.customerId))
      .where(where)
      .orderBy(asc(charges.dueDate))
      .limit(pageSize)
      .offset(offset);
    return {
      rows: rows.map((r) => ({ ...r.c, paidCents: r.paidCents, openCents: r.c.amountCents - r.paidCents, overdue: !!r.c.dueDate && r.c.dueDate < today && r.paidCents < r.c.amountCents, orderNumber: r.orderNumber, customerName: r.customerName })),
      total: tot.total,
      amountCents: tot.amount,
      paidCents: tot.paid,
      openCents: tot.amount - tot.paid,
      page,
      pageSize,
    };
  });
}

export async function listPayments(ctx: Ctx, f: { from?: string; to?: string; method?: string; accountId?: string; page?: number }) {
  requirePerm(ctx, "finance.view");
  const { page, pageSize, offset } = pageParams(f.page, 50);
  return withUser(ctx.user.id, async (tx) => {
    const conds = [];
    if (f.from) conds.push(gte(payments.receivedOn, f.from));
    if (f.to) conds.push(lte(payments.receivedOn, f.to));
    if (f.method) conds.push(eq(payments.method, f.method));
    if (f.accountId) conds.push(eq(payments.accountId, f.accountId));
    const where = conds.length ? and(...conds) : undefined;
    const [tot] = await tx.select({ total: sql<number>`count(*)::int`, net: sql<number>`coalesce(sum(${payments.amountCents}),0)::int` }).from(payments).where(where);
    const rows = await tx
      .select({ p: payments, orderNumber: orders.number, customerName: customers.name, accountName: financialAccounts.name })
      .from(payments)
      .leftJoin(orders, eq(orders.id, payments.orderId))
      .leftJoin(customers, eq(customers.id, payments.customerId))
      .innerJoin(financialAccounts, eq(financialAccounts.id, payments.accountId))
      .where(where)
      .orderBy(desc(payments.receivedOn), desc(payments.createdAt))
      .limit(pageSize)
      .offset(offset);
    return { rows, total: tot.total, netCents: tot.net, page, pageSize };
  });
}

export async function listCardReceivables(ctx: Ctx, status?: string) {
  requirePerm(ctx, "finance.view");
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({ r: cardReceivables, method: payments.method, installments: payments.installments, receivedOn: payments.receivedOn, orderNumber: orders.number })
      .from(cardReceivables)
      .innerJoin(payments, eq(payments.id, cardReceivables.paymentId))
      .leftJoin(orders, eq(orders.id, payments.orderId))
      .where(status ? eq(cardReceivables.status, status) : undefined)
      .orderBy(asc(cardReceivables.expectedDate)),
  );
}

// ─── Despesas ───

const expenseSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  description: zText(200).min(2, "Descreva a despesa"),
  categoryId: z.string().uuid("Selecione a categoria"),
  supplier: zText(120).default(""),
  competenceDate: z.string(),
  dueDate: z.string(),
  amountCents: zCents.refine((n) => n > 0, "Informe o valor"),
  notes: zText(500).default(""),
});

export async function saveExpense(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "finance.edit");
  const d = parseInput(expenseSchema, input);
  return withUser(ctx.user.id, async (tx) => {
    if (d.id) {
      const [e] = await tx.select().from(expenses).where(eq(expenses.id, d.id)).for("update");
      if (!e) throw new NotFoundError();
      if (e.status !== "open") throw new ConflictError("Despesa paga ou cancelada não pode ser editada.");
      await tx.update(expenses).set({ ...d, id: undefined }).where(eq(expenses.id, d.id));
      await audit(tx, ctx, { action: "expense.update", entity: "expenses", entityId: d.id, data: { before: e.amountCents, after: d.amountCents } });
      return d.id;
    }
    const [row] = await tx.insert(expenses).values({ ...d, id: undefined, createdBy: ctx.user.id }).returning({ id: expenses.id });
    await audit(tx, ctx, { action: "expense.create", entity: "expenses", entityId: row.id, data: { amountCents: d.amountCents } });
    return row.id;
  });
}

export async function payExpense(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "finance.edit");
  const d = parseInput(z.object({ expenseId: z.string().uuid(), paidOn: z.string(), accountId: z.string().uuid("Selecione a conta"), idempotencyKey: z.string().optional().nullable() }), input);
  return withUser(ctx.user.id, async (tx) => {
    await once(tx, d.idempotencyKey, "expense.pay", ctx.user.id, async () => {
      const [e] = await tx.select().from(expenses).where(eq(expenses.id, d.expenseId)).for("update");
      if (!e) throw new NotFoundError();
      if (e.status !== "open") throw new ConflictError("Despesa já baixada ou cancelada.");
      await tx.update(expenses).set({ status: "paid", paidOn: d.paidOn, accountId: d.accountId }).where(eq(expenses.id, e.id));
      await tx.insert(cashMovements).values({ accountId: d.accountId, direction: "out", amountCents: e.amountCents, occurredOn: d.paidOn, kind: "expense", expenseId: e.id, categoryId: e.categoryId, description: e.description, createdBy: ctx.user.id });
      await audit(tx, ctx, { action: "expense.pay", entity: "expenses", entityId: e.id });
      return true;
    });
  });
}

export async function cancelExpense(ctx: Ctx, expenseId: string, reason: string) {
  requirePerm(ctx, "finance.edit");
  if (!reason?.trim()) throw new ValidationError("Informe o motivo", { reason: "Obrigatório" });
  await withUser(ctx.user.id, async (tx) => {
    const [e] = await tx.select().from(expenses).where(eq(expenses.id, expenseId)).for("update");
    if (!e || e.status !== "open") throw new ConflictError("Somente despesas em aberto podem ser canceladas.");
    await tx.update(expenses).set({ status: "cancelled" }).where(eq(expenses.id, expenseId));
    await audit(tx, ctx, { action: "expense.cancel", entity: "expenses", entityId: expenseId, reason });
  });
}

export async function listExpenses(ctx: Ctx, f: { from?: string; to?: string; dateBase?: "due" | "competence" | "paid"; status?: string; categoryId?: string; page?: number }) {
  requirePerm(ctx, "finance.view");
  const { page, pageSize, offset } = pageParams(f.page, 50);
  return withUser(ctx.user.id, async (tx) => {
    const col = f.dateBase === "competence" ? expenses.competenceDate : f.dateBase === "paid" ? expenses.paidOn : expenses.dueDate;
    const conds = [];
    if (f.from) conds.push(gte(col, f.from));
    if (f.to) conds.push(lte(col, f.to));
    if (f.status) conds.push(eq(expenses.status, f.status));
    if (f.categoryId) conds.push(eq(expenses.categoryId, f.categoryId));
    const where = conds.length ? and(...conds) : undefined;
    const [tot] = await tx.select({ total: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(case when ${expenses.status} <> 'cancelled' then ${expenses.amountCents} end),0)::int` }).from(expenses).where(where);
    const rows = await tx
      .select({ e: expenses, categoryName: financeCategories.name, accountName: financialAccounts.name })
      .from(expenses)
      .innerJoin(financeCategories, eq(financeCategories.id, expenses.categoryId))
      .leftJoin(financialAccounts, eq(financialAccounts.id, expenses.accountId))
      .where(where)
      .orderBy(asc(expenses.dueDate))
      .limit(pageSize)
      .offset(offset);
    return { rows, total: tot.total, amountCents: tot.amount, page, pageSize };
  });
}

/** Transferência entre contas: movimentação entre saldos, fora de receita/despesa. */
export async function createTransfer(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "finance.edit");
  const d = parseInput(
    z.object({ fromAccountId: z.string().uuid("Conta de origem"), toAccountId: z.string().uuid("Conta de destino"), amountCents: zCents.refine((n) => n > 0, "Informe o valor"), occurredOn: z.string(), description: zText(200).default(""), idempotencyKey: z.string().optional().nullable() }),
    input,
  );
  if (d.fromAccountId === d.toAccountId) throw new ValidationError("Selecione contas diferentes.", { toAccountId: "Conta igual à origem" });
  return withUser(ctx.user.id, async (tx) => {
    const { result } = await once(tx, d.idempotencyKey, "transfer", ctx.user.id, async () => {
      const [t] = await tx.insert(transfers).values({ ...d, idempotencyKey: undefined, createdBy: ctx.user.id } as typeof transfers.$inferInsert).returning({ id: transfers.id });
      await tx.insert(cashMovements).values([
        { accountId: d.fromAccountId, direction: "out", amountCents: d.amountCents, occurredOn: d.occurredOn, kind: "transfer", transferId: t.id, description: d.description || "Transferência", createdBy: ctx.user.id },
        { accountId: d.toAccountId, direction: "in", amountCents: d.amountCents, occurredOn: d.occurredOn, kind: "transfer", transferId: t.id, description: d.description || "Transferência", createdBy: ctx.user.id },
      ]);
      await audit(tx, ctx, { action: "transfer.create", entity: "transfers", entityId: t.id, data: { amountCents: d.amountCents } });
      return t.id;
    });
    return result;
  });
}

/** Receita reconhecida e custo da venda no período, por tipo e por pedido (mesma base do Dashboard). */
export async function revenueAndCogs(ctx: Ctx, p: { from: string; to: string }) {
  requirePerm(ctx, "finance.view");
  return withUser(ctx.user.id, async (tx) => {
    const rev = await tx
      .select({ kind: revenueEntries.kind, n: sql<number>`coalesce(sum(${revenueEntries.amountCents}),0)::int` })
      .from(revenueEntries)
      .where(and(gte(revenueEntries.recognizedOn, p.from), lte(revenueEntries.recognizedOn, p.to)))
      .groupBy(revenueEntries.kind);
    const cogs = await tx
      .select({ kind: cogsEntries.kind, n: sql<number>`coalesce(sum(${cogsEntries.costCents}),0)::int`, liters: sql<number>`coalesce(sum(${cogsEntries.liters} * ${cogsEntries.quantity}),0)::int` })
      .from(cogsEntries)
      .where(and(gte(cogsEntries.recognizedOn, p.from), lte(cogsEntries.recognizedOn, p.to)))
      .groupBy(cogsEntries.kind);
    const byOrder = await tx.execute<{ order_id: string; number: number; customer: string; revenue: number; cogs: number }>(sql`
      with r as (select order_id, sum(amount_cents)::int as revenue from app.revenue_entries where recognized_on between ${p.from} and ${p.to} group by order_id),
           c as (select order_id, sum(cost_cents)::int as cogs from app.cogs_entries where recognized_on between ${p.from} and ${p.to} group by order_id)
      select o.id as order_id, o.number, cu.name as customer, coalesce(r.revenue,0)::int as revenue, coalesce(c.cogs,0)::int as cogs
      from (select order_id from r union select order_id from c) ids
      join app.orders o on o.id = ids.order_id
      join app.customers cu on cu.id = o.customer_id
      left join r on r.order_id = ids.order_id
      left join c on c.order_id = ids.order_id
      order by o.number desc
      limit 500`);
    const revenueCents = rev.reduce((a, r) => a + r.n, 0);
    const cogsCents = cogs.reduce((a, r) => a + r.n, 0);
    return { revenue: rev, cogs, revenueCents, cogsCents, grossCents: revenueCents - cogsCents, byOrder: byOrder.rows };
  });
}
