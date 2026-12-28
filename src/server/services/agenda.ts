import { PONTE_USER_ID } from "../ponte/ids";
import { and, asc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { zonedToInstant } from "@/domain/dates";
import { evaluateManualOrder, planRoute, type RouteStopInput } from "@/domain/routing";
import { audit } from "../audit";
import { can, requireAny, requirePerm, type Ctx } from "../context";
import { withUser, type Tx } from "../db/client";
import { agendaTasks, consignmentLines, customerInteractions, customers, equipment, orderEquipment, orderItems, orders, products, routes, users, type Address } from "../db/schema";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { loadSettings, parseInput, zOptUuid, zText, zTime, q } from "./common";

export interface AgendaFilters {
  from: string;
  to: string;
  assignedTo?: string;
  city?: string;
  kind?: string;
  status?: string;
  mine?: boolean;
}

function scopeToMe(ctx: Ctx) {
  return !can(ctx, "agenda.view");
}

export async function listTasks(ctx: Ctx, f: AgendaFilters) {
  requireAny(ctx, ["agenda.view", "agenda.execute"]);
  return withUser(ctx.user.id, async (tx) => {
    const conds = [gte(agendaTasks.scheduledDate, f.from), lte(agendaTasks.scheduledDate, f.to)];
    if (scopeToMe(ctx) || f.mine) conds.push(eq(agendaTasks.assignedTo, ctx.user.id));
    else if (f.assignedTo === "none") conds.push(isNull(agendaTasks.assignedTo));
    else if (f.assignedTo) conds.push(eq(agendaTasks.assignedTo, f.assignedTo));
    if (f.kind) conds.push(eq(agendaTasks.kind, f.kind));
    if (f.status) conds.push(eq(agendaTasks.status, f.status));
    else conds.push(ne(agendaTasks.status, "cancelled"));
    if (f.city) conds.push(sql`lower(${agendaTasks.address}->>'city') = lower(${f.city})`);
    return tx
      .select({ t: agendaTasks, assignedName: users.name, customerName: customers.name, orderNumber: orders.number })
      .from(agendaTasks)
      .leftJoin(users, eq(users.id, agendaTasks.assignedTo))
      .leftJoin(customers, eq(customers.id, agendaTasks.customerId))
      .leftJoin(orders, eq(orders.id, agendaTasks.orderId))
      .where(and(...conds))
      .orderBy(asc(agendaTasks.scheduledDate), asc(agendaTasks.routeSeq), asc(agendaTasks.windowStart));
  });
}

const taskSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  kind: z.enum(["delivery", "pickup", "installation", "uninstallation", "maintenance", "sanitization", "visit", "followup", "equipment_pickup"]),
  title: zText(200).min(2, "Informe o título"),
  customerId: zOptUuid,
  assignedTo: zOptUuid,
  scheduledDate: z.string(),
  windowStart: zTime,
  windowEnd: zTime,
  durationMin: z.number().int().min(1).max(600).default(20),
  priority: z.number().int().min(0).max(5).default(0),
  notes: zText(1000).default(""),
  address: z.object({ street: zText(200).optional(), number: zText(20).optional(), district: zText(100).optional(), city: zText(100).optional(), state: zText(2).optional(), lat: z.number().nullable().optional(), lng: z.number().nullable().optional() }).optional().nullable(),
});

/** Cria/edita tarefa manual ou ajusta compromisso de pedido (preservando vínculo e histórico). */
export async function saveTask(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "agenda.edit");
  const d = parseInput(taskSchema, input);
  if (d.windowStart && d.windowEnd && d.windowEnd < d.windowStart) throw new ValidationError("Janela inválida", { windowEnd: "Fim antes do início" });
  return withUser(ctx.user.id, async (tx) => {
    let address = (d.address ?? null) as Address | null;
    if (!address && d.customerId) {
      const [c] = await tx.select({ address: customers.address }).from(customers).where(eq(customers.id, d.customerId));
      address = c?.address ?? {};
    }
    if (d.id) {
      const [t] = await tx.select().from(agendaTasks).where(eq(agendaTasks.id, d.id)).for("update");
      if (!t) throw new NotFoundError();
      if (t.status === "done") throw new ConflictError("Tarefa realizada não pode ser alterada.");
      await tx
        .update(agendaTasks)
        .set({ title: d.title, assignedTo: d.assignedTo, scheduledDate: d.scheduledDate, windowStart: d.windowStart, windowEnd: d.windowEnd, durationMin: d.durationMin, priority: d.priority, notes: d.notes, address: address ?? t.address, updatedAt: new Date(), routeId: t.scheduledDate === d.scheduledDate && t.assignedTo === d.assignedTo ? t.routeId : null })
        .where(eq(agendaTasks.id, d.id));
      await audit(tx, ctx, { action: "task.update", entity: "agenda_tasks", entityId: d.id, data: { from: [t.scheduledDate, t.assignedTo], to: [d.scheduledDate, d.assignedTo] } });
      return d.id;
    }
    const [row] = await tx
      .insert(agendaTasks)
      .values({ kind: d.kind, title: d.title, customerId: d.customerId, assignedTo: d.assignedTo, scheduledDate: d.scheduledDate, windowStart: d.windowStart, windowEnd: d.windowEnd, durationMin: d.durationMin, priority: d.priority, notes: d.notes, address: address ?? {}, source: "manual" })
      .returning({ id: agendaTasks.id });
    return row.id;
  });
}

export async function cancelTask(ctx: Ctx, id: string, reason: string) {
  requirePerm(ctx, "agenda.edit");
  await withUser(ctx.user.id, async (tx) => {
    const [t] = await tx.select().from(agendaTasks).where(eq(agendaTasks.id, id));
    if (!t || t.status === "done") throw new ConflictError("Tarefa já realizada.");
    await tx.update(agendaTasks).set({ status: "cancelled", resultNotes: reason, updatedAt: new Date() }).where(eq(agendaTasks.id, id));
    await audit(tx, ctx, { action: "task.cancel", entity: "agenda_tasks", entityId: id, reason });
  });
}

const completeSchema = z.object({
  id: z.string().uuid(),
  outcome: z.enum(["done", "failed"]),
  notes: zText(2000).default(""),
  visit: z.object({ delivered: zText(500).default(""), collected: zText(500).default(""), left: zText(500).default("") }).optional().nullable(),
});

/** Registro de realização/ocorrência pelo responsável (visão do entregador). */
export async function completeTask(ctx: Ctx, input: unknown) {
  requireAny(ctx, ["agenda.execute", "agenda.edit"]);
  const d = parseInput(completeSchema, input);
  if (d.outcome === "failed" && !d.notes.trim()) throw new ValidationError("Descreva a ocorrência.", { notes: "Obrigatório" });
  return withUser(ctx.user.id, async (tx) => {
    const [t] = await tx.select().from(agendaTasks).where(eq(agendaTasks.id, d.id)).for("update");
    if (!t) throw new NotFoundError("Tarefa não encontrada ou fora do seu escopo");
    if (!can(ctx, "agenda.edit") && t.assignedTo !== ctx.user.id) throw new ForbiddenError();
    if (t.status === "done") return;
    await tx
      .update(agendaTasks)
      .set({ status: d.outcome, resultNotes: d.notes, result: d.visit ? { visit: d.visit } : null, doneAt: new Date(), doneBy: ctx.user.id, updatedAt: new Date() })
      .where(eq(agendaTasks.id, t.id));
    if (t.customerId && (d.visit || d.outcome === "failed")) {
      await tx.insert(customerInteractions).values({
        customerId: t.customerId,
        userId: ctx.user.id,
        kind: d.outcome === "failed" ? "occurrence" : "visit",
        summary: d.outcome === "failed" ? `Ocorrência em ${t.title}: ${d.notes}` : `Visita registrada: ${t.title}${d.notes ? ` — ${d.notes}` : ""}`,
        data: d.visit ? { visit: d.visit, taskId: t.id } : { taskId: t.id },
      });
    }
    await audit(tx, ctx, { action: `task.${d.outcome}`, entity: "agenda_tasks", entityId: t.id, reason: d.notes || null });
  });
}

/** Visão do entregador: somente dados necessários (sem preços/custos). */
export async function driverDay(ctx: Ctx, date: string, driverId?: string) {
  requireAny(ctx, ["agenda.execute", "agenda.view"]);
  const who = can(ctx, "agenda.view") && driverId ? driverId : ctx.user.id;
  return withUser(ctx.user.id, async (tx) => {
    const tasks = await tx
      .select({ t: agendaTasks, customerName: customers.name, customerPhone: customers.phone, orderNumber: orders.number, onsiteName: orders.onsiteContactName, onsitePhone: orders.onsiteContactPhone, deliveryNotes: orders.deliveryNotes })
      .from(agendaTasks)
      .leftJoin(customers, eq(customers.id, agendaTasks.customerId))
      .leftJoin(orders, eq(orders.id, agendaTasks.orderId))
      .where(and(eq(agendaTasks.scheduledDate, date), eq(agendaTasks.assignedTo, who), ne(agendaTasks.status, "cancelled")))
      .orderBy(asc(agendaTasks.routeSeq), asc(agendaTasks.windowStart));
    const orderIds = [...new Set(tasks.map((t) => t.t.orderId).filter(Boolean))] as string[];
    const items = orderIds.length
      ? await tx
          .select({ orderId: orderItems.orderId, brand: products.brand, name: products.name, liters: orderItems.liters, quantity: orderItems.quantity, modality: orderItems.modality })
          .from(orderItems)
          .innerJoin(products, eq(products.id, orderItems.productId))
          .where(inArray(orderItems.orderId, orderIds))
      : [];
    const cons = orderIds.length
      ? await tx
          .select({ orderId: consignmentLines.orderId, liters: consignmentLines.liters, pending: sql<number>`(${consignmentLines.delivered} - ${consignmentLines.consumed} - ${consignmentLines.returnedOk} - ${consignmentLines.returnedLoss})::int`, emptiesDue: sql<number>`(${consignmentLines.consumed} - ${consignmentLines.emptiesReturned})::int` })
          .from(consignmentLines)
          .where(inArray(consignmentLines.orderId, orderIds))
      : [];
    const eqs = orderIds.length
      ? await tx
          .select({ orderId: orderEquipment.orderId, code: equipment.code, name: equipment.name, mode: orderEquipment.mode, status: orderEquipment.status })
          .from(orderEquipment)
          .innerJoin(equipment, eq(equipment.id, orderEquipment.equipmentId))
          .where(and(inArray(orderEquipment.orderId, orderIds), ne(orderEquipment.status, "cancelled")))
      : [];
    return tasks.map((r) => ({
      ...r.t,
      customerName: r.customerName,
      contactName: r.onsiteName || r.customerName,
      contactPhone: r.onsitePhone || r.customerPhone,
      orderNumber: r.orderNumber,
      deliveryNotes: r.deliveryNotes ?? r.t.notes,
      items: items.filter((i) => i.orderId === r.t.orderId),
      toCollect: cons.filter((c) => c.orderId === r.t.orderId),
      equipment: eqs.filter((e) => e.orderId === r.t.orderId),
    }));
  });
}

// ─── Rotas ───

async function routeStops(tx: Tx, date: string, driverId: string) {
  return tx
    .select()
    .from(agendaTasks)
    .where(and(eq(agendaTasks.scheduledDate, date), eq(agendaTasks.assignedTo, driverId), inArray(agendaTasks.status, ["planned", "in_progress"]), ne(agendaTasks.kind, "followup")))
    .orderBy(asc(agendaTasks.routeSeq));
}

function toStop(t: typeof agendaTasks.$inferSelect, date: string): RouteStopInput {
  const a = t.address ?? {};
  const complete = !!(a.street && a.city) && a.lat !== null && a.lat !== undefined && a.lng !== null && a.lng !== undefined;
  return {
    id: t.id,
    point: complete ? { lat: Number(a.lat), lng: Number(a.lng) } : null,
    windowStart: t.windowStart ? zonedToInstant(date, t.windowStart).getTime() : null,
    windowEnd: t.windowEnd ? zonedToInstant(date, t.windowEnd).getTime() : null,
    serviceMinutes: t.durationMin,
    priority: t.priority,
    lockedPosition: t.locked && t.routeSeq !== null ? t.routeSeq : null,
  };
}

export async function getRoute(ctx: Ctx, date: string, driverId: string) {
  requireAny(ctx, ["agenda.view", "agenda.execute"]);
  if (!can(ctx, "agenda.view") && driverId !== ctx.user.id) throw new ForbiddenError();
  return withUser(ctx.user.id, async (tx) => {
    const settings = await loadSettings(tx);
    const [route] = await tx.select().from(routes).where(and(eq(routes.routeDate, date), eq(routes.driverId, driverId)));
    const tasks = await routeStops(tx, date, driverId);
    const ordered = [...tasks].sort((a, b) => (a.routeSeq ?? 999) - (b.routeSeq ?? 999));
    const plan = evaluateManualOrder({
      start: { lat: settings.routePrefs.startLat, lng: settings.routePrefs.startLng },
      startTime: zonedToInstant(date, route?.startTime ?? settings.routePrefs.startTime).getTime(),
      speedKmh: settings.routePrefs.speedKmh,
      stops: ordered.map((t) => toStop(t, date)),
    });
    const custIds = [...new Set(tasks.map((t) => t.customerId).filter(Boolean))] as string[];
    const custRows = custIds.length ? await tx.select({ id: customers.id, name: customers.name }).from(customers).where(inArray(customers.id, custIds)) : [];
    const doneToday = await tx
      .select({ id: agendaTasks.id, title: agendaTasks.title, status: agendaTasks.status, doneAt: agendaTasks.doneAt })
      .from(agendaTasks)
      .where(and(eq(agendaTasks.scheduledDate, date), eq(agendaTasks.assignedTo, driverId), inArray(agendaTasks.status, ["done", "failed"])));
    return {
      route: route ?? null,
      startAddress: settings.routePrefs.startAddress,
      stops: ordered.map((t) => ({ ...t, customerName: custRows.find((c) => c.id === t.customerId)?.name ?? null, eta: plan.stops.find((s) => s.id === t.id) ?? null })),
      pendingAddress: plan.pendingAddress,
      conflicts: plan.conflicts,
      totalKm: plan.totalKm,
      executed: doneToday,
    };
  });
}

/** Propõe ordem de paradas (janelas primeiro, depois proximidade) e grava a rota planejada. */
export async function optimizeRoute(ctx: Ctx, date: string, driverId: string, startTime?: string) {
  requirePerm(ctx, "agenda.edit");
  return withUser(ctx.user.id, async (tx) => {
    const settings = await loadSettings(tx);
    const [existing] = await tx.select().from(routes).where(and(eq(routes.routeDate, date), eq(routes.driverId, driverId))).for("update");
    if (existing?.status === "executed") throw new ConflictError("Rota já executada.");
    const tasks = await routeStops(tx, date, driverId);
    const st = startTime ?? existing?.startTime ?? settings.routePrefs.startTime;
    const plan = planRoute({
      start: { lat: settings.routePrefs.startLat, lng: settings.routePrefs.startLng },
      startTime: zonedToInstant(date, st).getTime(),
      speedKmh: settings.routePrefs.speedKmh,
      stops: tasks.map((t) => toStop(t, date)),
    });
    let routeId = existing?.id;
    if (!routeId) {
      const [r] = await tx.insert(routes).values({ routeDate: date, driverId, startTime: st, createdBy: ctx.user.id }).returning({ id: routes.id });
      routeId = r.id;
    }
    for (const s of plan.stops) await tx.update(agendaTasks).set({ routeId, routeSeq: s.position, updatedAt: new Date() }).where(eq(agendaTasks.id, s.id));
    let seq = plan.stops.length;
    for (const id of plan.pendingAddress) await tx.update(agendaTasks).set({ routeId, routeSeq: seq++, updatedAt: new Date() }).where(eq(agendaTasks.id, id));
    await tx.update(routes).set({ status: "planned", startTime: st, totalKm: String(plan.totalKm), plan: { conflicts: plan.conflicts, pendingAddress: plan.pendingAddress, at: new Date().toISOString() }, updatedAt: new Date() }).where(eq(routes.id, routeId));
    return { conflicts: plan.conflicts, pendingAddress: plan.pendingAddress, totalKm: plan.totalKm };
  });
}

/** Reordenação manual (ids na nova ordem); paradas travadas mantêm posição no próximo cálculo. */
export async function reorderRoute(ctx: Ctx, date: string, driverId: string, orderedIds: string[], lockedIds: string[] = []) {
  requirePerm(ctx, "agenda.edit");
  return withUser(ctx.user.id, async (tx) => {
    let [route] = await tx.select().from(routes).where(and(eq(routes.routeDate, date), eq(routes.driverId, driverId)));
    if (!route) [route] = await tx.insert(routes).values({ routeDate: date, driverId, createdBy: ctx.user.id }).returning();
    if (route.status === "executed") throw new ConflictError("Rota já executada.");
    for (let i = 0; i < orderedIds.length; i++) {
      await tx.update(agendaTasks).set({ routeId: route.id, routeSeq: i, locked: lockedIds.includes(orderedIds[i]), updatedAt: new Date() }).where(and(eq(agendaTasks.id, orderedIds[i]), eq(agendaTasks.assignedTo, driverId)));
    }
    await tx.update(routes).set({ status: route.status === "released" ? "planned" : route.status, updatedAt: new Date() }).where(eq(routes.id, route.id));
  });
}

/** Divide paradas: transfere tarefas para outro entregador (recalcula o restante depois). */
export async function reassignStops(ctx: Ctx, taskIds: string[], toDriverId: string) {
  requirePerm(ctx, "agenda.edit");
  return withUser(ctx.user.id, async (tx) => {
    for (const id of taskIds) {
      await tx.update(agendaTasks).set({ assignedTo: toDriverId, routeId: null, routeSeq: null, locked: false, updatedAt: new Date() }).where(and(eq(agendaTasks.id, id), ne(agendaTasks.status, "done")));
    }
    await audit(tx, ctx, { action: "route.split", entity: "agenda_tasks", entityId: null, data: { taskIds, toDriverId } });
  });
}

export async function setRouteStatus(ctx: Ctx, date: string, driverId: string, status: "planned" | "released" | "executed") {
  if (status === "executed") requireAny(ctx, ["agenda.edit", "agenda.execute"]);
  else requirePerm(ctx, "agenda.edit");
  if (!can(ctx, "agenda.edit") && driverId !== ctx.user.id) throw new ForbiddenError();
  return withUser(ctx.user.id, async (tx) => {
    const [route] = await tx.select().from(routes).where(and(eq(routes.routeDate, date), eq(routes.driverId, driverId))).for("update");
    if (!route) throw new NotFoundError("Planeje a rota antes.");
    await tx.update(routes).set({ status, releasedAt: status === "released" ? new Date() : route.releasedAt, executedAt: status === "executed" ? new Date() : route.executedAt, updatedAt: new Date() }).where(eq(routes.id, route.id));
    await audit(tx, ctx, { action: `route.${status}`, entity: "routes", entityId: route.id });
  });
}

/** Corrige endereço/coordenadas de uma parada (mantém vínculo com o pedido). */
export async function fixStopAddress(ctx: Ctx, taskId: string, address: Address) {
  requirePerm(ctx, "agenda.edit");
  return withUser(ctx.user.id, async (tx) => {
    const [t] = await tx.select().from(agendaTasks).where(eq(agendaTasks.id, taskId));
    if (!t) throw new NotFoundError();
    await tx.update(agendaTasks).set({ address: { ...t.address, ...address }, updatedAt: new Date() }).where(eq(agendaTasks.id, taskId));
  });
}

export async function listDrivers(ctx: Ctx) {
  requireAny(ctx, ["agenda.view", "agenda.edit"]);
  return withUser(ctx.user.id, async (tx) =>
    tx
      .select({ id: users.id, name: users.name, roleKey: sql<string>`(select key from app.roles r where r.id = ${q(users.roleId)})` })
      .from(users)
      .where(and(eq(users.status, "active"), ne(users.id, PONTE_USER_ID)))
      .orderBy(asc(users.name)),
  );
}
