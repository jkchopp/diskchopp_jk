/**
 * Indicadores e relatórios. Cada métrica declara sua data-base e usa as mesmas
 * consultas da lista filtrada que a explica, para que os totais fechem.
 *
 * Data-base:
 *  - Vendas confirmadas / litros / ticket: data do pedido (orders.order_date), status confirmado em diante.
 *  - Receita reconhecida: data de reconhecimento (expedição para venda/serviços; consumo para consignação).
 *  - Custo do produto: data de reconhecimento (expedição: venda/bonificação; consumo: consignação).
 *  - Recebimentos em caixa: data do recebimento (payments.received_on), líquido de estornos.
 *  - A receber: posição atual das cobranças ativas (filtro por vencimento).
 *  - Despesas: competência.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { addDays, todayISO } from "@/domain/dates";
import { can, requireAny, requirePerm, type Ctx } from "../context";
import { withUser } from "../db/client";
import {
  agendaTasks,
  auditLog,
  charges,
  cogsEntries,
  customers,
  equipment,
  expenses,
  orderItems,
  orders,
  payments,
  products,
  revenueEntries,
  stockCounts,
  users,
} from "../db/schema";
import { balancesTx } from "./stock";
import { pageParams, q } from "./common";

export const VALID_ORDER_STATUSES = ["confirmed", "dispatched", "delivered", "closed"] as const;

export interface Period {
  from: string;
  to: string;
}

export const METRIC_BASIS = {
  sales: "Data do pedido · pedidos confirmados, expedidos, entregues ou encerrados",
  revenue: "Data de reconhecimento · venda/serviços na expedição, consignado no consumo",
  cash: "Data do recebimento · líquido de estornos",
  receivable: "Posição atual · cobranças ativas em aberto",
  expenses: "Competência · despesas não canceladas",
  cogs: "Data de reconhecimento · venda/bonificação na expedição, consignado no consumo",
} as const;

export async function salesSummary(ctx: Ctx, p: Period & { customerKind?: string }) {
  requireAny(ctx, ["dashboard.view", "reports.view", "orders.view"]);
  return withUser(ctx.user.id, async (tx) => {
    const where = and(
      inArray(orders.status, [...VALID_ORDER_STATUSES]),
      gte(orders.orderDate, p.from),
      lte(orders.orderDate, p.to),
      p.customerKind ? eq(orders.customerKind, p.customerKind) : undefined,
    );
    const [s] = await tx
      .select({ count: sql<number>`count(*)::int`, valueCents: sql<number>`coalesce(sum(${orders.dueTotalCents}),0)::int`, potentialCents: sql<number>`coalesce(sum(${orders.consignedPotentialCents}),0)::int` })
      .from(orders)
      .where(where);
    const [l] = await tx
      .select({ liters: sql<number>`coalesce(sum(${orderItems.liters} * ${orderItems.quantity}),0)::int` })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(and(where, eq(orderItems.modality, "sale")));
    return { ...s, litersSold: l.liters, ticketCents: s.count ? Math.round(s.valueCents / s.count) : 0 };
  });
}

export async function dashboard(ctx: Ctx, p: Period) {
  requirePerm(ctx, "dashboard.view");
  const sales = await salesSummary(ctx, p);
  const today = todayISO();
  const showFinance = can(ctx, "finance.view");
  return withUser(ctx.user.id, async (tx) => {
    let finance: null | { revenueCents: number; cogsCents: number; cashCents: number; receivableCents: number; overdueCents: number; expensesCents: number; marginBps: number | null } = null;
    if (showFinance) {
      const [rev] = await tx.select({ n: sql<number>`coalesce(sum(${revenueEntries.amountCents}),0)::int` }).from(revenueEntries).where(and(gte(revenueEntries.recognizedOn, p.from), lte(revenueEntries.recognizedOn, p.to)));
      const [cogs] = await tx.select({ n: sql<number>`coalesce(sum(${cogsEntries.costCents}),0)::int` }).from(cogsEntries).where(and(gte(cogsEntries.recognizedOn, p.from), lte(cogsEntries.recognizedOn, p.to)));
      const [cash] = await tx.select({ n: sql<number>`coalesce(sum(${payments.amountCents}),0)::int` }).from(payments).where(and(gte(payments.receivedOn, p.from), lte(payments.receivedOn, p.to)));
      const paid = sql<number>`coalesce((select sum(pa.amount_cents) from app.payment_allocations pa where pa.charge_id = ${q(charges.id)}),0)`;
      const [rec] = await tx
        .select({
          open: sql<number>`coalesce(sum(greatest(${charges.amountCents} - ${paid},0)),0)::int`,
          overdue: sql<number>`coalesce(sum(case when ${charges.dueDate} < ${today} then greatest(${charges.amountCents} - ${paid},0) end),0)::int`,
        })
        .from(charges)
        .where(isNull(charges.cancelledAt));
      const [exp] = await tx.select({ n: sql<number>`coalesce(sum(${expenses.amountCents}),0)::int` }).from(expenses).where(and(ne(expenses.status, "cancelled"), gte(expenses.competenceDate, p.from), lte(expenses.competenceDate, p.to)));
      finance = {
        revenueCents: rev.n,
        cogsCents: cogs.n,
        cashCents: cash.n,
        receivableCents: rec.open,
        overdueCents: rec.overdue,
        expensesCents: exp.n,
        marginBps: rev.n > 0 ? Math.round(((rev.n - cogs.n) * 10000) / rev.n) : null,
      };
    }
    const [ops] = await tx
      .select({
        deliveriesToday: sql<number>`count(*) filter (where ${agendaTasks.kind} = 'delivery')::int`,
        pickupsToday: sql<number>`count(*) filter (where ${agendaTasks.kind} in ('pickup','equipment_pickup'))::int`,
        doneToday: sql<number>`count(*) filter (where ${agendaTasks.status} = 'done')::int`,
      })
      .from(agendaTasks)
      .where(and(eq(agendaTasks.scheduledDate, today), ne(agendaTasks.status, "cancelled")));
    const upcoming = await tx
      .select({ id: orders.id, number: orders.number, eventDate: orders.eventDate, eventLocation: orders.eventLocation, customerName: customers.name })
      .from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(and(inArray(orders.status, ["confirmed", "dispatched", "delivered"]), gte(orders.eventDate, today), lte(orders.eventDate, addDays(today, 7))))
      .orderBy(asc(orders.eventDate))
      .limit(8);
    const [cons] = await tx
      .select({
        lines: sql<number>`count(*) filter (where delivered > consumed + returned_ok + returned_loss)::int`,
        barrels: sql<number>`coalesce(sum(delivered - consumed - returned_ok - returned_loss),0)::int`,
        potentialCents: sql<number>`coalesce(sum((delivered - consumed - returned_ok - returned_loss) * unit_cents),0)::int`,
      })
      .from(sql`app.consignment_lines`);
    let boletos = { count: 0, openCents: 0 };
    if (showFinance) {
      const [b] = await tx
        .select({ count: sql<number>`count(*)::int`, openCents: sql<number>`coalesce(sum(${charges.amountCents} - coalesce((select sum(pa.amount_cents) from app.payment_allocations pa where pa.charge_id = ${q(charges.id)}),0)),0)::int` })
        .from(charges)
        .where(and(isNull(charges.cancelledAt), sql`${charges.boletoCode} is not null`, sql`${charges.amountCents} > coalesce((select sum(pa.amount_cents) from app.payment_allocations pa where pa.charge_id = ${q(charges.id)}),0)`));
      boletos = b;
    }
    // Série diária do "Valor vendido": mesmo filtro de salesSummary, então a soma fecha com o total.
    const salesDaily = await tx
      .select({ day: orders.orderDate, valueCents: sql<number>`coalesce(sum(${orders.dueTotalCents}),0)::int`, count: sql<number>`count(*)::int` })
      .from(orders)
      .where(and(inArray(orders.status, [...VALID_ORDER_STATUSES]), gte(orders.orderDate, p.from), lte(orders.orderDate, p.to)))
      .groupBy(orders.orderDate)
      .orderBy(asc(orders.orderDate));
    const bal = can(ctx, "stock.view") || can(ctx, "orders.view") ? await balancesTx(tx) : [];
    const overdueEq = await tx
      .select({ id: equipment.id, code: equipment.code, name: equipment.name, expectedReturnDate: equipment.expectedReturnDate, customerName: customers.name })
      .from(equipment)
      .leftJoin(customers, eq(customers.id, equipment.currentCustomerId))
      .where(and(sql`${equipment.status} in ('at_event','fixed_at_customer')`, sql`${equipment.expectedReturnDate} < ${today}`));
    return {
      period: p,
      basis: METRIC_BASIS,
      sales,
      salesDaily,
      finance,
      ops,
      upcoming,
      consignment: cons,
      boletos,
      negativeStock: bal.filter((b) => b.negative),
      overdueEquipment: overdueEq,
    };
  });
}

/** Relatório de vendas agrupado (mesma definição do Dashboard). */
export async function salesReport(ctx: Ctx, p: Period & { groupBy: "customer" | "brand" | "kind" | "day"; customerKind?: string }) {
  requirePerm(ctx, "reports.view");
  return withUser(ctx.user.id, async (tx) => {
    const where = and(inArray(orders.status, [...VALID_ORDER_STATUSES]), gte(orders.orderDate, p.from), lte(orders.orderDate, p.to), p.customerKind ? eq(orders.customerKind, p.customerKind) : undefined);
    if (p.groupBy === "brand") {
      return tx
        .select({
          key: products.brand,
          liters: sql<number>`coalesce(sum(case when ${orderItems.modality}='sale' then ${orderItems.liters} * ${orderItems.quantity} end),0)::int`,
          valueCents: sql<number>`coalesce(sum(case when ${orderItems.modality}='sale' then ${orderItems.lineCents} end),0)::int`,
          potentialCents: sql<number>`coalesce(sum(case when ${orderItems.modality}='consignment' then ${orderItems.lineCents} end),0)::int`,
          orders: sql<number>`count(distinct ${orders.id})::int`,
        })
        .from(orderItems)
        .innerJoin(orders, eq(orders.id, orderItems.orderId))
        .innerJoin(products, eq(products.id, orderItems.productId))
        .where(where)
        .groupBy(products.brand)
        .orderBy(desc(sql`3`));
    }
    const key =
      p.groupBy === "customer" ? customers.name : p.groupBy === "kind" ? orders.customerKind : sql<string>`${orders.orderDate}::text`;
    return tx
      .select({
        key: sql<string>`${key}`,
        orders: sql<number>`count(*)::int`,
        valueCents: sql<number>`coalesce(sum(${orders.dueTotalCents}),0)::int`,
        potentialCents: sql<number>`coalesce(sum(${orders.consignedPotentialCents}),0)::int`,
        liters: sql<number>`coalesce(sum((select coalesce(sum(i.liters * i.quantity),0) from app.order_items i where i.order_id = ${q(orders.id)} and i.modality = 'sale')),0)::int`,
      })
      .from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(where)
      .groupBy(key)
      .orderBy(p.groupBy === "day" ? asc(key) : desc(sql`3`));
  });
}

export async function countsReport(ctx: Ctx) {
  requirePerm(ctx, "reports.view");
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({
        number: stockCounts.number,
        status: stockCounts.status,
        cutoffAt: stockCounts.cutoffAt,
        approvedAt: stockCounts.approvedAt,
        lines: sql<number>`(select count(*)::int from app.stock_count_lines l where l.count_id = ${q(stockCounts.id)})`,
        divergent: sql<number>`(select count(*)::int from app.stock_count_lines l where l.count_id = ${q(stockCounts.id)} and l.counted_qty is distinct from l.reference_qty)`,
        netAdjustment: sql<number>`(select coalesce(sum(l.adjustment_qty),0)::int from app.stock_count_lines l where l.count_id = ${q(stockCounts.id)})`,
      })
      .from(stockCounts)
      .orderBy(desc(stockCounts.number)),
  );
}

export async function equipmentAtCustomersReport(ctx: Ctx) {
  requirePerm(ctx, "reports.view");
  return withUser(ctx.user.id, async (tx) => {
    const rows = await tx
      .select({ code: equipment.code, name: equipment.name, status: equipment.status, customerName: customers.name, since: equipment.custodySince, expectedReturnDate: equipment.expectedReturnDate, internalValueCents: equipment.internalValueCents })
      .from(equipment)
      .leftJoin(customers, eq(customers.id, equipment.currentCustomerId))
      .where(sql`${equipment.status} in ('at_event','fixed_at_customer')`)
      .orderBy(asc(customers.name));
    return can(ctx, "orders.view_costs") ? rows : rows.map((r) => ({ ...r, internalValueCents: null }));
  });
}

export async function auditTrail(ctx: Ctx, f: { entity?: string; entityId?: string; action?: string; page?: number }) {
  requirePerm(ctx, "audit.view");
  const { page, pageSize, offset } = pageParams(f.page, 50);
  return withUser(ctx.user.id, async (tx) => {
    const where = and(
      f.entity ? eq(auditLog.entity, f.entity) : undefined,
      f.entityId ? eq(auditLog.entityId, f.entityId) : undefined,
      f.action ? sql`${auditLog.action} like ${f.action + "%"}` : undefined,
    );
    const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(auditLog).where(where);
    const rows = await tx
      .select({ a: auditLog, userName: users.name })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.userId))
      .where(where)
      .orderBy(desc(auditLog.createdAt))
      .limit(pageSize)
      .offset(offset);
    return { rows, total, page, pageSize };
  });
}
