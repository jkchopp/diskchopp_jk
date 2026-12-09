import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { applyConsignmentEvent, ConsignmentError, pendingQuantity, type ConsignmentEventKind } from "@/domain/consignment";
import { diffDays, todayISO } from "@/domain/dates";
import { costCents } from "@/domain/money";
import { audit } from "../audit";
import { requireAny, requirePerm, type Ctx } from "../context";
import { withUser } from "../db/client";
import {
  chargeAdjustments,
  charges,
  cogsEntries,
  consignmentEvents,
  consignmentLines,
  containerMovements,
  customers,
  orders,
  productVariants,
  products,
  revenueEntries,
  users,
} from "../db/schema";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { loadSettings, parseInput, zText, q } from "./common";
import { postMovement } from "./stock";

const eventSchema = z.object({
  lineId: z.string().uuid(),
  kind: z.enum(["consume", "return_ok", "return_loss", "empty_return"]),
  quantity: z.number().int().refine((n) => n !== 0, "Quantidade inválida"),
  condition: zText(200).optional().nullable(),
  reason: zText(300).optional().nullable(),
  idempotencyKey: z.string().min(8, "Chave de operação ausente"),
});

/**
 * Registra consumo, devolução apta, devolução imprópria ou recolha de vazio.
 * - consumo: converte só aquela quantidade em cobrança e reconhece custo (sem nova saída física);
 * - devolvido apto: entrada física e fim da custódia;
 * - impróprio/perda: custo de perda, sem entrada de líquido;
 * - vazio: apenas vasilhame.
 * Quantidades negativas são correções auditadas (exigem motivo).
 */
export async function registerConsignmentEvent(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "consignment.manage");
  const d = parseInput(eventSchema, input);
  const isCorrection = d.quantity < 0;
  if (isCorrection && !d.reason?.trim()) throw new ValidationError("Correção exige motivo.", { reason: "Informe o motivo" });
  return withUser(ctx.user.id, async (tx) => {
    const [dup] = await tx.select({ id: consignmentEvents.id }).from(consignmentEvents).where(eq(consignmentEvents.idempotencyKey, d.idempotencyKey));
    if (dup) return { eventId: dup.id, replayed: true };
    const [line] = await tx.select().from(consignmentLines).where(eq(consignmentLines.id, d.lineId)).for("update");
    if (!line) throw new NotFoundError("Linha de consignação não encontrada");
    const [o] = await tx.select().from(orders).where(eq(orders.id, line.orderId));
    const settings = await loadSettings(tx);
    let next;
    try {
      next = applyConsignmentEvent(
        { delivered: line.delivered, consumed: line.consumed, returnedOk: line.returnedOk, returnedLoss: line.returnedLoss, emptiesReturned: line.emptiesReturned },
        d.kind as ConsignmentEventKind,
        d.quantity,
      );
    } catch (e) {
      if (e instanceof ConsignmentError) throw new ValidationError(e.message, { quantity: e.message });
      throw e;
    }
    const today = todayISO();
    // Ids gerados antes: o evento é imutável (sem UPDATE) e referencia a cobrança.
    const ev = { id: crypto.randomUUID() };
    const chargeId = d.kind === "consume" && !isCorrection ? crypto.randomUUID() : null;
    await tx.insert(consignmentEvents).values({ id: ev.id, lineId: line.id, orderId: line.orderId, kind: d.kind, quantity: d.quantity, condition: d.condition ?? null, isCorrection, reason: d.reason ?? null, userId: ctx.user.id, idempotencyKey: d.idempotencyKey, chargeId });
    const variantLabel = `${line.liters} L`;

    if (d.kind === "consume") {
      const cost = costCents(line.costPerLiterE4, line.liters, Math.abs(d.quantity));
      if (!isCorrection) {
        await tx
          .insert(charges)
          .values({
            id: chargeId!,
            orderId: line.orderId,
            customerId: line.customerId,
            consignmentLineId: line.id,
            consignmentEventId: ev.id,
            kind: "consignment",
            description: `Consignado consumido: ${d.quantity} × barril ${variantLabel} (pedido #${o.number})`,
            amountCents: line.unitCents * d.quantity,
            dueDate: today,
            competenceDate: today,
            createdBy: ctx.user.id,
          });
      } else {
        // Correção: reduz as cobranças de consumo ainda em aberto, da mais recente para a mais antiga.
        let toReduce = line.unitCents * -d.quantity;
        const list = await tx
          .select({ c: charges, paid: sql<number>`coalesce((select sum(pa.amount_cents) from app.payment_allocations pa where pa.charge_id = ${q(charges.id)}),0)::int` })
          .from(charges)
          .where(and(eq(charges.consignmentLineId, line.id), sql`${charges.cancelledAt} is null`))
          .orderBy(sql`${charges.createdAt} desc`)
          .for("update");
        for (const { c, paid } of list) {
          if (toReduce <= 0) break;
          const reducible = c.amountCents - paid;
          const r = Math.min(reducible, toReduce);
          if (r <= 0) continue;
          await tx.insert(chargeAdjustments).values({ chargeId: c.id, previousCents: c.amountCents, newCents: c.amountCents - r, reason: d.reason!, userId: ctx.user.id });
          await tx.update(charges).set({ amountCents: c.amountCents - r }).where(eq(charges.id, c.id));
          toReduce -= r;
        }
        if (toReduce > 0) throw new ConflictError("Consumo já pago não pode ser corrigido sem estorno do recebimento.");
      }
      await tx.insert(revenueEntries).values({ orderId: line.orderId, orderItemId: line.orderItemId, consignmentEventId: ev.id, kind: "consignment", amountCents: line.unitCents * d.quantity, recognizedOn: today });
      await tx.insert(cogsEntries).values({ orderId: line.orderId, orderItemId: line.orderItemId, consignmentEventId: ev.id, kind: "consignment", quantity: d.quantity, liters: line.liters * d.quantity, costCents: isCorrection ? -cost : cost, recognizedOn: today });
    }
    if (d.kind === "return_ok") {
      await postMovement(tx, ctx.user.id, { variantId: line.variantId, kind: "consignment_return_ok", physicalDelta: d.quantity, orderId: line.orderId, orderItemId: line.orderItemId, consignmentEventId: ev.id, reason: d.condition ?? "Devolvido apto" });
      if (settings.containersEnabled) await tx.insert(containerMovements).values({ liters: line.liters, kind: "full_return", quantity: -d.quantity, customerId: line.customerId, orderId: line.orderId, consignmentEventId: ev.id, userId: ctx.user.id });
    }
    if (d.kind === "return_loss") {
      const cost = costCents(line.costPerLiterE4, line.liters, Math.abs(d.quantity));
      await tx.insert(cogsEntries).values({ orderId: line.orderId, orderItemId: line.orderItemId, consignmentEventId: ev.id, kind: "loss", quantity: d.quantity, liters: line.liters * d.quantity, costCents: isCorrection ? -cost : cost, recognizedOn: today });
      if (settings.containersEnabled && d.condition !== "not_returned") {
        await tx.insert(containerMovements).values({ liters: line.liters, kind: "full_return", quantity: -d.quantity, customerId: line.customerId, orderId: line.orderId, consignmentEventId: ev.id, userId: ctx.user.id, notes: "Barril devolvido impróprio" });
      }
    }
    if (d.kind === "empty_return") {
      if (!settings.containersEnabled) throw new ValidationError("Controle de vasilhame desabilitado nas configurações.");
      await tx.insert(containerMovements).values({ liters: line.liters, kind: "empty_return", quantity: -d.quantity, customerId: line.customerId, orderId: line.orderId, consignmentEventId: ev.id, userId: ctx.user.id });
    }
    await tx
      .update(consignmentLines)
      .set({ consumed: next.consumed, returnedOk: next.returnedOk, returnedLoss: next.returnedLoss, emptiesReturned: next.emptiesReturned, version: line.version + 1, updatedAt: new Date() })
      .where(eq(consignmentLines.id, line.id));
    await audit(tx, ctx, {
      action: isCorrection ? `consignment.correction_${d.kind}` : `consignment.${d.kind}`,
      entity: "consignment_lines",
      entityId: line.id,
      reason: d.reason ?? null,
      data: { quantity: d.quantity, orderId: line.orderId },
    });
    return { eventId: ev.id, replayed: false };
  });
}

export interface ConsignmentFilters {
  customerId?: string;
  onlyOpen?: boolean;
}

/** Pendências por cliente: entrega, recolha prevista, tempo em aberto, potencial e devido. */
export async function listConsignments(ctx: Ctx, f: ConsignmentFilters = {}) {
  requireAny(ctx, ["consignment.manage", "orders.view", "finance.view"]);
  return withUser(ctx.user.id, async (tx) => {
    const rows = await tx
      .select({
        l: consignmentLines,
        orderNumber: orders.number,
        customerName: customers.name,
        brand: products.brand,
        productName: products.name,
        chargedCents: sql<number>`coalesce((select sum(c.amount_cents) from app.charges c where c.consignment_line_id = ${q(consignmentLines.id)} and c.cancelled_at is null),0)::int`,
        paidCents: sql<number>`coalesce((select sum(pa.amount_cents) from app.payment_allocations pa join app.charges c on c.id = pa.charge_id where c.consignment_line_id = ${q(consignmentLines.id)} and c.cancelled_at is null),0)::int`,
      })
      .from(consignmentLines)
      .innerJoin(orders, eq(orders.id, consignmentLines.orderId))
      .innerJoin(customers, eq(customers.id, consignmentLines.customerId))
      .innerJoin(productVariants, eq(productVariants.id, consignmentLines.variantId))
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(and(f.customerId ? eq(consignmentLines.customerId, f.customerId) : undefined))
      .orderBy(asc(consignmentLines.deliveredAt));
    const today = todayISO();
    const list = rows.map((r) => {
      const pending = pendingQuantity(r.l);
      const openDue = r.chargedCents - r.paidCents;
      return {
        ...r.l,
        orderNumber: r.orderNumber,
        customerName: r.customerName,
        product: `${r.brand} ${r.productName}`,
        pending,
        potentialCents: pending * r.l.unitCents,
        chargedCents: r.chargedCents,
        paidCents: r.paidCents,
        openDueCents: openDue,
        paymentState: r.chargedCents === 0 ? "none" : r.paidCents >= r.chargedCents ? "paid" : r.paidCents > 0 ? "partial" : "open",
        daysOpen: r.l.deliveredAt ? diffDays(r.l.deliveredAt.toISOString().slice(0, 10), today) : 0,
        overdue: !!r.l.expectedPickupDate && r.l.expectedPickupDate < today && pending > 0,
      };
    });
    return f.onlyOpen ? list.filter((l) => l.pending > 0 || l.openDueCents > 0) : list;
  });
}

export async function consignmentHistory(ctx: Ctx, lineId: string) {
  requireAny(ctx, ["consignment.manage", "orders.view"]);
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({ e: consignmentEvents, userName: users.name })
      .from(consignmentEvents)
      .leftJoin(users, eq(users.id, consignmentEvents.userId))
      .where(eq(consignmentEvents.lineId, lineId))
      .orderBy(asc(consignmentEvents.createdAt)),
  );
}
