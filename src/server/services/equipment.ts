import { and, asc, desc, eq, ilike, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { EquipmentStatus } from "@/domain/labels";
import { audit } from "../audit";
import { can, requireAny, requirePerm, type Ctx } from "../context";
import { withUser, type Tx } from "../db/client";
import { customers, equipment, equipmentMovements, equipmentReservations, orders, users } from "../db/schema";
import { ConflictError, NotFoundError, pgErrorCode, ValidationError } from "../errors";
import { ilikeTerm, parseInput, zOptDate, zOptUuid, zText } from "./common";

export async function listEquipment(ctx: Ctx, f: { q?: string; status?: string; category?: string } = {}) {
  requireAny(ctx, ["equipment.view", "orders.view", "orders.create"]);
  return withUser(ctx.user.id, async (tx) => {
    const rows = await tx
      .select({ e: equipment, customerName: customers.name, responsibleName: users.name })
      .from(equipment)
      .leftJoin(customers, eq(customers.id, equipment.currentCustomerId))
      .leftJoin(users, eq(users.id, equipment.responsibleUserId))
      .where(
        and(
          f.status ? eq(equipment.status, f.status) : undefined,
          f.category ? eq(equipment.category, f.category) : undefined,
          f.q ? or(ilike(equipment.name, ilikeTerm(f.q)), ilike(equipment.code, ilikeTerm(f.q)), ilike(equipment.assetTag, ilikeTerm(f.q)))! : undefined,
        ),
      )
      .orderBy(asc(equipment.code));
    const showValue = can(ctx, "orders.view_costs") || can(ctx, "equipment.edit");
    return rows.map((r) => ({ ...r.e, internalValueCents: showValue ? r.e.internalValueCents : null, customerName: r.customerName, responsibleName: r.responsibleName }));
  });
}

const equipmentSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  name: zText(120).min(2, "Informe o nome"),
  category: zText(60).min(2, "Informe a categoria"),
  code: zText(40).min(1, "Informe o código"),
  assetTag: zText(40).optional().nullable().transform((v) => (v ? v : null)),
  internalValueCents: z.number().int().min(0),
  serialNumber: zText(80).default(""),
  taps: z.number().int().min(0).max(20),
  weightKg: z.number().min(0).max(1000).nullable().optional(),
  specs: zText(1000).default(""),
  condition: zText(60).default("bom"),
});

export async function saveEquipment(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "equipment.edit");
  const d = parseInput(equipmentSchema, input);
  const values = { ...d, id: undefined, weightKg: d.weightKg === null || d.weightKg === undefined ? null : String(d.weightKg) };
  return withUser(ctx.user.id, async (tx) => {
    if (d.id) {
      const [before] = await tx.select().from(equipment).where(eq(equipment.id, d.id));
      if (!before) throw new NotFoundError();
      await tx.update(equipment).set({ ...values, updatedAt: new Date() }).where(eq(equipment.id, d.id));
      if (before.internalValueCents !== d.internalValueCents) {
        await audit(tx, ctx, { action: "equipment.value_change", entity: "equipment", entityId: d.id, data: { before: before.internalValueCents, after: d.internalValueCents } });
      }
      return d.id;
    }
    const [row] = await tx.insert(equipment).values(values).returning({ id: equipment.id });
    await tx.insert(equipmentMovements).values({ equipmentId: row.id, kind: "register", toStatus: "available", location: "Depósito", userId: ctx.user.id });
    await audit(tx, ctx, { action: "equipment.create", entity: "equipment", entityId: row.id });
    return row.id;
  });
}

export async function getEquipment(ctx: Ctx, id: string) {
  requireAny(ctx, ["equipment.view", "orders.view"]);
  return withUser(ctx.user.id, async (tx) => {
    const [row] = await tx
      .select({ e: equipment, customerName: customers.name, responsibleName: users.name })
      .from(equipment)
      .leftJoin(customers, eq(customers.id, equipment.currentCustomerId))
      .leftJoin(users, eq(users.id, equipment.responsibleUserId))
      .where(eq(equipment.id, id));
    if (!row) throw new NotFoundError("Equipamento não encontrado");
    const history = await tx
      .select({ m: equipmentMovements, userName: users.name, customerName: customers.name, orderNumber: orders.number })
      .from(equipmentMovements)
      .leftJoin(users, eq(users.id, equipmentMovements.userId))
      .leftJoin(customers, eq(customers.id, equipmentMovements.customerId))
      .leftJoin(orders, eq(orders.id, equipmentMovements.orderId))
      .where(eq(equipmentMovements.equipmentId, id))
      .orderBy(desc(equipmentMovements.occurredAt));
    const reservations = await tx
      .select({ id: equipmentReservations.id, mode: equipmentReservations.mode, period: equipmentReservations.period, status: equipmentReservations.status, orderNumber: orders.number, orderId: orders.id })
      .from(equipmentReservations)
      .leftJoin(orders, eq(orders.id, equipmentReservations.orderId))
      .where(and(eq(equipmentReservations.equipmentId, id), eq(equipmentReservations.status, "active")));
    const showValue = can(ctx, "orders.view_costs") || can(ctx, "equipment.edit");
    return {
      ...row.e,
      internalValueCents: showValue ? row.e.internalValueCents : null,
      customerName: row.customerName,
      responsibleName: row.responsibleName,
      history: history.map((h) => ({ ...h.m, userName: h.userName, customerName: h.customerName, orderNumber: h.orderNumber })),
      reservations,
    };
  });
}

export function rangeLiteral(start: Date, end: Date | null): string {
  return `[${start.toISOString()},${end ? end.toISOString() : "infinity"})`;
}

/** Reserva com verificação de sobreposição no banco (restrição EXCLUDE). */
export async function reserveEquipment(tx: Tx, userId: string, p: { equipmentId: string; orderId: string; mode: "temporary" | "fixed"; start: Date; end: Date | null }) {
  const [eq0] = await tx.select().from(equipment).where(eq(equipment.id, p.equipmentId)).for("update");
  if (!eq0) throw new NotFoundError("Equipamento não encontrado");
  if (eq0.status === "written_off") throw new ConflictError(`${eq0.code} está baixado.`);
  if (eq0.status === "maintenance") throw new ConflictError(`${eq0.code} está em manutenção.`);
  if (eq0.status === "fixed_at_customer" && eq0.currentOrderId !== p.orderId) {
    throw new ConflictError(`${eq0.code} está fixado em outro cliente.`);
  }
  // A linha do equipamento está bloqueada (FOR UPDATE): reservas concorrentes do mesmo
  // item são serializadas e a verificação abaixo enxerga a reserva vencedora.
  const conflicts = await tx
    .select({ number: orders.number })
    .from(equipmentReservations)
    .leftJoin(orders, eq(orders.id, equipmentReservations.orderId))
    .where(and(eq(equipmentReservations.equipmentId, p.equipmentId), eq(equipmentReservations.status, "active"), sql`${equipmentReservations.period} && ${rangeLiteral(p.start, p.end)}::tstzrange`));
  const conflictError = (numbers: number[]) =>
    new ConflictError(`Conflito de reserva: ${eq0.code} (${eq0.name}) já está reservado neste período${numbers.length ? ` pelo pedido #${numbers.join(", #")}` : ""}.`);
  if (conflicts.length) throw conflictError(conflicts.map((c) => c.number).filter((n): n is number => n !== null));
  let reservationId: string;
  try {
    // Savepoint: a restrição de exclusão (última barreira) não aborta a transação externa.
    reservationId = await tx.transaction(async (sp) => {
      const [r] = await sp
        .insert(equipmentReservations)
        .values({ equipmentId: p.equipmentId, orderId: p.orderId, mode: p.mode, period: rangeLiteral(p.start, p.end), createdBy: userId })
        .returning({ id: equipmentReservations.id });
      return r.id;
    });
  } catch (err) {
    if (pgErrorCode(err) === "23P01") throw conflictError([]);
    throw err;
  }
  if (eq0.status === "available") {
    await tx.update(equipment).set({ status: "reserved", version: eq0.version + 1, updatedAt: new Date() }).where(eq(equipment.id, p.equipmentId));
  }
  await tx.insert(equipmentMovements).values({ equipmentId: p.equipmentId, kind: "reserve", orderId: p.orderId, fromStatus: eq0.status, toStatus: eq0.status === "available" ? "reserved" : eq0.status, userId });
  return reservationId;
}

export async function releaseReservation(tx: Tx, userId: string, reservationId: string, orderId: string | null) {
  const [r] = await tx.select().from(equipmentReservations).where(eq(equipmentReservations.id, reservationId)).for("update");
  if (!r || r.status !== "active") return;
  await tx.update(equipmentReservations).set({ status: "released" }).where(eq(equipmentReservations.id, reservationId));
  const [e] = await tx.select().from(equipment).where(eq(equipment.id, r.equipmentId)).for("update");
  const [other] = await tx
    .select({ id: equipmentReservations.id })
    .from(equipmentReservations)
    .where(and(eq(equipmentReservations.equipmentId, r.equipmentId), eq(equipmentReservations.status, "active"), ne(equipmentReservations.id, reservationId)));
  if (e && e.status === "reserved" && !other) {
    await tx.update(equipment).set({ status: "available", version: e.version + 1, updatedAt: new Date() }).where(eq(equipment.id, e.id));
  }
  await tx.insert(equipmentMovements).values({ equipmentId: r.equipmentId, kind: "release", orderId, fromStatus: e?.status, toStatus: e?.status === "reserved" && !other ? "available" : e?.status, userId });
}

export async function checkAvailability(ctx: Ctx, equipmentId: string, start: Date, end: Date | null, ignoreOrderId?: string | null) {
  requireAny(ctx, ["equipment.view", "orders.create", "orders.edit"]);
  return withUser(ctx.user.id, async (tx) => {
    const rows = await tx
      .select({ number: orders.number, orderId: orders.id })
      .from(equipmentReservations)
      .leftJoin(orders, eq(orders.id, equipmentReservations.orderId))
      .where(
        and(
          eq(equipmentReservations.equipmentId, equipmentId),
          eq(equipmentReservations.status, "active"),
          ignoreOrderId ? ne(equipmentReservations.orderId, ignoreOrderId) : undefined,
          sql`${equipmentReservations.period} && ${rangeLiteral(start, end)}::tstzrange`,
        ),
      );
    return { available: rows.length === 0, conflicts: rows };
  });
}

const movementSchema = z.object({
  equipmentId: z.string().uuid(),
  kind: z.enum(["maintenance_start", "maintenance_end", "sanitization", "return", "transfer", "withdraw", "write_off", "fix"]),
  customerId: zOptUuid,
  location: zText(200).optional().default(""),
  responsibleUserId: zOptUuid,
  expectedReturnDate: zOptDate,
  notes: zText(500).optional().default(""),
});

/** Movimentações formais (manutenção, assepsia, retorno, transferência, retirada, baixa). */
export async function moveEquipment(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "equipment.edit");
  const d = parseInput(movementSchema, input);
  return withUser(ctx.user.id, async (tx) => {
    const [e] = await tx.select().from(equipment).where(eq(equipment.id, d.equipmentId)).for("update");
    if (!e) throw new NotFoundError();
    let to: EquipmentStatus = e.status as EquipmentStatus;
    const patch: Partial<typeof equipment.$inferInsert> = {};
    switch (d.kind) {
      case "maintenance_start":
        if (["at_event", "fixed_at_customer"].includes(e.status)) throw new ConflictError("Registre o retorno antes da manutenção.");
        to = "maintenance";
        Object.assign(patch, { currentLocation: d.location || "Manutenção" });
        break;
      case "maintenance_end":
        if (e.status !== "maintenance") throw new ConflictError("Equipamento não está em manutenção.");
        to = "available";
        Object.assign(patch, { currentLocation: "Depósito" });
        break;
      case "sanitization":
        break;
      case "return":
      case "withdraw":
        if (!["at_event", "fixed_at_customer"].includes(e.status)) throw new ConflictError("Equipamento não está com cliente.");
        to = "available";
        Object.assign(patch, { currentCustomerId: null, currentOrderId: null, currentLocation: "Depósito", custodySince: null, expectedReturnDate: null, responsibleUserId: null });
        await tx.update(equipmentReservations).set({ status: "completed" }).where(and(eq(equipmentReservations.equipmentId, e.id), eq(equipmentReservations.status, "active"), sql`${equipmentReservations.orderId} is not distinct from ${e.currentOrderId}`));
        break;
      case "transfer":
        if (!d.customerId) throw new ValidationError("Selecione o cliente de destino.", { customerId: "Obrigatório" });
        to = e.status === "available" ? "fixed_at_customer" : (e.status as EquipmentStatus);
        Object.assign(patch, { currentCustomerId: d.customerId, currentLocation: d.location || e.currentLocation, custodySince: new Date() });
        break;
      case "fix":
        if (!d.customerId) throw new ValidationError("Selecione o cliente.", { customerId: "Obrigatório" });
        to = "fixed_at_customer";
        Object.assign(patch, { currentCustomerId: d.customerId, currentLocation: d.location, custodySince: new Date() });
        break;
      case "write_off":
        if (["at_event", "fixed_at_customer"].includes(e.status)) throw new ConflictError("Registre o retorno antes da baixa.");
        to = "written_off";
        await tx.update(equipmentReservations).set({ status: "released" }).where(and(eq(equipmentReservations.equipmentId, e.id), eq(equipmentReservations.status, "active")));
        break;
    }
    if (d.responsibleUserId !== null) patch.responsibleUserId = d.responsibleUserId;
    if (d.expectedReturnDate) patch.expectedReturnDate = d.expectedReturnDate;
    await tx.update(equipment).set({ ...patch, status: to, version: e.version + 1, updatedAt: new Date() }).where(eq(equipment.id, e.id));
    await tx.insert(equipmentMovements).values({
      equipmentId: e.id,
      kind: d.kind,
      customerId: d.customerId ?? e.currentCustomerId,
      orderId: e.currentOrderId,
      fromStatus: e.status,
      toStatus: to,
      location: d.location || null,
      responsibleUserId: d.responsibleUserId,
      notes: d.notes || null,
      userId: ctx.user.id,
    });
    await audit(tx, ctx, { action: `equipment.${d.kind}`, entity: "equipment", entityId: e.id, reason: d.notes || null });
  });
}

/** Equipamentos com retirada atrasada (previsão vencida e ainda com cliente). */
export async function overdueEquipment(ctx: Ctx, today: string) {
  requireAny(ctx, ["equipment.view", "dashboard.view"]);
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({ id: equipment.id, code: equipment.code, name: equipment.name, expectedReturnDate: equipment.expectedReturnDate, customerName: customers.name })
      .from(equipment)
      .leftJoin(customers, eq(customers.id, equipment.currentCustomerId))
      .where(and(sql`${equipment.status} in ('at_event','fixed_at_customer')`, sql`${equipment.expectedReturnDate} < ${today}`)),
  );
}
