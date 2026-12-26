import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { computeCommissions, monthRange, type CommissionInputRow } from "@/domain/commission";
import { audit } from "../audit";
import { requireAny, requirePerm, type Ctx } from "../context";
import { withUser } from "../db/client";
import { customers, orders, sellers } from "../db/schema";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { digits, parseInput, q, zText } from "./common";
import { VALID_ORDER_STATUSES } from "./metrics";

const sellerSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  name: zText(120).min(2, "Informe o nome do vendedor"),
  phone: zText(20).default(""),
  notes: zText(500).default(""),
});

/** Vendedores com a quantidade de clientes indicados. */
export async function listSellers(ctx: Ctx) {
  requireAny(ctx, ["customers.view", "reports.view"]);
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({
        id: sellers.id,
        name: sellers.name,
        phone: sellers.phone,
        notes: sellers.notes,
        active: sellers.active,
        customers: sql<number>`(select count(*)::int from app.customers c where c.seller_id = ${q(sellers.id)} and c.merged_into_id is null)`,
      })
      .from(sellers)
      .orderBy(asc(sellers.name)),
  );
}

/** Opções para o cadastro do cliente: ativos + o vendedor atual (mesmo inativo). */
export async function sellerOptions(ctx: Ctx, currentId?: string | null) {
  const all = await listSellers(ctx);
  return all.filter((s) => s.active || s.id === currentId).map((s) => ({ id: s.id, name: s.active ? s.name : `${s.name} (inativo)` }));
}

export async function saveSeller(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "customers.edit");
  const d = parseInput(sellerSchema, input);
  const name = d.name.replace(/\s+/g, " ").trim();
  return withUser(ctx.user.id, async (tx) => {
    const [dup] = await tx
      .select({ id: sellers.id })
      .from(sellers)
      .where(and(sql`lower(${sellers.name}) = lower(${name})`, d.id ? sql`${sellers.id} <> ${d.id}` : undefined));
    if (dup) throw new ConflictError("Já existe um vendedor com este nome.");
    const values = { name, phone: digits(d.phone), notes: d.notes, updatedAt: new Date() };
    if (d.id) {
      const [row] = await tx.update(sellers).set(values).where(eq(sellers.id, d.id)).returning({ id: sellers.id });
      if (!row) throw new NotFoundError("Vendedor não encontrado");
      await audit(tx, ctx, { action: "seller.update", entity: "sellers", entityId: d.id });
      return d.id;
    }
    const [row] = await tx.insert(sellers).values({ ...values, createdBy: ctx.user.id }).returning({ id: sellers.id });
    await audit(tx, ctx, { action: "seller.create", entity: "sellers", entityId: row.id });
    return row.id;
  });
}

export async function setSellerActive(ctx: Ctx, id: string, active: boolean) {
  requirePerm(ctx, "customers.edit");
  return withUser(ctx.user.id, async (tx) => {
    const [row] = await tx.update(sellers).set({ active, updatedAt: new Date() }).where(eq(sellers.id, id)).returning({ id: sellers.id });
    if (!row) throw new NotFoundError("Vendedor não encontrado");
    await audit(tx, ctx, { action: active ? "seller.activate" : "seller.deactivate", entity: "sellers", entityId: id });
  });
}

/** Exclui só vendedor sem clientes vinculados; com clientes, use "Desativar". */
export async function deleteSeller(ctx: Ctx, id: string) {
  requirePerm(ctx, "customers.edit");
  return withUser(ctx.user.id, async (tx) => {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(customers).where(eq(customers.sellerId, id));
    if (n > 0) throw new ValidationError(`Este vendedor tem ${n} cliente(s) vinculado(s). Desvincule os clientes ou desative o vendedor.`);
    const [row] = await tx.delete(sellers).where(eq(sellers.id, id)).returning({ id: sellers.id });
    if (!row) throw new NotFoundError("Vendedor não encontrado");
    await audit(tx, ctx, { action: "seller.delete", entity: "sellers", entityId: id });
  });
}

/**
 * Comissões do mês (data do pedido). Litros = venda + consignado consumido; o vendedor
 * é o vinculado hoje ao cadastro do cliente.
 */
export async function commissionReport(ctx: Ctx, month: string, sellerId?: string | null) {
  requirePerm(ctx, "reports.view");
  const range = monthRange(month);
  if (!range) throw new ValidationError("Mês inválido");
  const rows = await withUser(ctx.user.id, (tx) =>
    tx
      .select({
        sellerId: sellers.id,
        sellerName: sellers.name,
        customerId: customers.id,
        customerName: customers.name,
        orders: sql<number>`count(distinct ${orders.id})::int`,
        liters: sql<number>`coalesce(sum(
          (select coalesce(sum(i.liters * i.quantity),0) from app.order_items i where i.order_id = ${q(orders.id)} and i.modality = 'sale')
          + (select coalesce(sum(l.liters * l.consumed),0) from app.consignment_lines l where l.order_id = ${q(orders.id)})
        ),0)::int`,
      })
      .from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .innerJoin(sellers, eq(sellers.id, customers.sellerId))
      .where(
        and(
          isNotNull(customers.sellerId),
          sellerId ? eq(customers.sellerId, sellerId) : undefined,
          inArray(orders.status, [...VALID_ORDER_STATUSES]),
          isNull(orders.deletedAt),
          gte(orders.orderDate, range.from),
          lte(orders.orderDate, range.to),
        ),
      )
      .groupBy(sellers.id, sellers.name, customers.id, customers.name),
  );
  return { month, ...range, ...computeCommissions(rows.filter((r) => r.liters > 0) as CommissionInputRow[]) };
}
