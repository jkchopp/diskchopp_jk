/**
 * Consultas financeiras compartilhadas (pedido, consignação, Dashboard, relatórios).
 * Uma única definição de "devido", "pago" e "recebido" para todo o sistema.
 */
import { and, asc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { derivePaymentStatus, type PaymentStatus } from "@/domain/payments";
import type { Tx } from "../db/client";
import { charges, paymentAllocations, payments } from "../db/schema";
import { q } from "./common";

/** Total devido (cobranças ativas) por pedido. */
export const orderDueSql = (orderId: SQL | unknown): SQL<number> =>
  sql<number>`coalesce((select sum(c.amount_cents) from app.charges c where c.order_id = ${q(orderId)} and c.cancelled_at is null),0)::int`;

/** Total alocado às cobranças ativas do pedido. */
export const orderPaidSql = (orderId: SQL | unknown): SQL<number> =>
  sql<number>`coalesce((select sum(pa.amount_cents) from app.payment_allocations pa join app.charges c on c.id = pa.charge_id where c.order_id = ${q(orderId)} and c.cancelled_at is null),0)::int`;

/** Dinheiro efetivamente recebido no pedido (líquido de estornos). */
export const orderReceivedSql = (orderId: SQL | unknown): SQL<number> =>
  sql<number>`coalesce((select sum(p.amount_cents) from app.payments p where p.order_id = ${q(orderId)}),0)::int`;

export interface ChargeView {
  id: string;
  kind: string;
  description: string;
  amountCents: number;
  paidCents: number;
  openCents: number;
  dueDate: string | null;
  boletoCode: string | null;
  consignmentLineId: string | null;
  cancelledAt: Date | null;
  status: PaymentStatus;
}

export async function orderCharges(tx: Tx, orderId: string): Promise<ChargeView[]> {
  const rows = await tx
    .select({
      c: charges,
      paid: sql<number>`coalesce(sum(${paymentAllocations.amountCents}),0)::int`,
    })
    .from(charges)
    .leftJoin(paymentAllocations, eq(paymentAllocations.chargeId, charges.id))
    .where(eq(charges.orderId, orderId))
    .groupBy(charges.id)
    .orderBy(asc(charges.createdAt));
  return rows.map(({ c, paid }) => ({
    id: c.id,
    kind: c.kind,
    description: c.description,
    amountCents: c.amountCents,
    paidCents: paid,
    openCents: c.cancelledAt ? 0 : Math.max(0, c.amountCents - paid),
    dueDate: c.dueDate,
    boletoCode: c.boletoCode,
    consignmentLineId: c.consignmentLineId,
    cancelledAt: c.cancelledAt,
    status: c.cancelledAt ? "nothing_due" : derivePaymentStatus(c.amountCents, paid),
  }));
}

export interface OrderFinance {
  charges: ChargeView[];
  dueCents: number;
  paidCents: number;
  openCents: number;
  receivedCents: number;
  /** Recebido e não alocado a cobrança ativa: a regularizar/devolver. */
  excessCents: number;
  status: PaymentStatus;
  /** Situação apenas da parte exigível na confirmação (cobrança principal). */
  mainStatus: PaymentStatus;
  consignment: { dueCents: number; paidCents: number; status: PaymentStatus };
}

export async function orderFinance(tx: Tx, orderId: string): Promise<OrderFinance> {
  const list = await orderCharges(tx, orderId);
  const active = list.filter((c) => !c.cancelledAt);
  const due = active.reduce((a, c) => a + c.amountCents, 0);
  const paid = active.reduce((a, c) => a + Math.min(c.paidCents, c.amountCents), 0);
  const [r] = await tx.select({ n: sql<number>`coalesce(sum(${payments.amountCents}),0)::int` }).from(payments).where(eq(payments.orderId, orderId));
  const received = r?.n ?? 0;
  const main = active.filter((c) => c.kind === "order");
  const cons = active.filter((c) => c.kind === "consignment");
  const sum = (l: ChargeView[], f: (c: ChargeView) => number) => l.reduce((a, c) => a + f(c), 0);
  return {
    charges: list,
    dueCents: due,
    paidCents: paid,
    openCents: due - paid,
    receivedCents: received,
    excessCents: Math.max(0, received - paid),
    status: derivePaymentStatus(due, received),
    mainStatus: derivePaymentStatus(sum(main, (c) => c.amountCents), sum(main, (c) => c.paidCents)),
    consignment: {
      dueCents: sum(cons, (c) => c.amountCents),
      paidCents: sum(cons, (c) => c.paidCents),
      status: derivePaymentStatus(sum(cons, (c) => c.amountCents), sum(cons, (c) => c.paidCents)),
    },
  };
}

export async function openChargesForUpdate(tx: Tx, orderId: string) {
  // Bloqueia as cobranças do pedido para serializar recebimentos concorrentes.
  await tx.select({ id: charges.id }).from(charges).where(and(eq(charges.orderId, orderId), isNull(charges.cancelledAt))).for("update");
  return (await orderCharges(tx, orderId)).filter((c) => !c.cancelledAt && c.openCents > 0);
}
