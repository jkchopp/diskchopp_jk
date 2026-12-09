import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "../audit";
import { can, requireAny, requirePerm, type Ctx } from "../context";
import { withUser } from "../db/client";
import { agendaTasks, customers, equipment, orderServices, orders, technicalServices, users } from "../db/schema";
import { ForbiddenError, NotFoundError } from "../errors";
import { parseInput, zCents, zText } from "./common";

export async function listCatalog(ctx: Ctx, includeInactive = false) {
  requireAny(ctx, ["services.view", "orders.create", "orders.view"]);
  return withUser(ctx.user.id, (tx) =>
    tx.select().from(technicalServices).where(includeInactive ? undefined : eq(technicalServices.status, "active")).orderBy(asc(technicalServices.name)),
  );
}

const serviceSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  name: zText(120).min(2, "Informe o nome"),
  description: zText(1000).default(""),
  category: z.enum(["installation", "uninstallation", "sanitization", "maintenance", "delivery", "other"]),
  priceCents: zCents,
  status: z.enum(["active", "inactive"]),
  checklist: z.array(zText(200)).default([]),
});

export async function saveService(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "services.edit");
  const d = parseInput(serviceSchema, input);
  return withUser(ctx.user.id, async (tx) => {
    if (d.id) {
      const [before] = await tx.select().from(technicalServices).where(eq(technicalServices.id, d.id));
      if (!before) throw new NotFoundError();
      await tx.update(technicalServices).set({ ...d, id: undefined, updatedAt: new Date() }).where(eq(technicalServices.id, d.id));
      if (before.priceCents !== d.priceCents) {
        await audit(tx, ctx, { action: "price.service_change", entity: "technical_services", entityId: d.id, data: { before: before.priceCents, after: d.priceCents } });
      }
      return d.id;
    }
    const [row] = await tx.insert(technicalServices).values({ ...d, id: undefined }).returning({ id: technicalServices.id });
    return row.id;
  });
}

/** Serviços vendidos nos pedidos (agendados, em andamento, concluídos). */
export async function listExecutions(ctx: Ctx, status?: string) {
  requireAny(ctx, ["services.view", "orders.view"]);
  return withUser(ctx.user.id, async (tx) => {
    const rows = await tx
      .select({
        s: orderServices,
        orderNumber: orders.number,
        orderStatus: orders.status,
        customerName: customers.name,
        equipmentCode: equipment.code,
        responsibleName: users.name,
      })
      .from(orderServices)
      .innerJoin(orders, eq(orders.id, orderServices.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(equipment, eq(equipment.id, orderServices.equipmentId))
      .leftJoin(users, eq(users.id, orderServices.responsibleId))
      .where(and(status ? eq(orderServices.status, status) : undefined, sql`${orders.status} <> 'draft'`, can(ctx, "orders.view") ? undefined : eq(orderServices.responsibleId, ctx.user.id)))
      .orderBy(desc(orderServices.scheduledDate));
    return rows.map((r) => ({ ...r.s, unitCents: can(ctx, "orders.view") ? r.s.unitCents : null, orderNumber: r.orderNumber, orderStatus: r.orderStatus, customerName: r.customerName, equipmentCode: r.equipmentCode, responsibleName: r.responsibleName }));
  });
}

export async function updateExecution(ctx: Ctx, input: unknown) {
  const d = parseInput(
    z.object({ id: z.string().uuid(), status: z.enum(["scheduled", "in_progress", "done", "cancelled"]), executionNotes: zText(2000).default("") }),
    input,
  );
  return withUser(ctx.user.id, async (tx) => {
    const [s] = await tx.select().from(orderServices).where(eq(orderServices.id, d.id)).for("update");
    if (!s) throw new NotFoundError();
    if (!can(ctx, "services.edit") && !(can(ctx, "agenda.execute") && s.responsibleId === ctx.user.id)) throw new ForbiddenError();
    await tx.update(orderServices).set({ status: d.status, executionNotes: d.executionNotes, doneAt: d.status === "done" ? new Date() : null }).where(eq(orderServices.id, d.id));
    // Mesma origem alimenta a agenda.
    const taskStatus = d.status === "done" ? "done" : d.status === "in_progress" ? "in_progress" : d.status === "cancelled" ? "cancelled" : "planned";
    await tx.update(agendaTasks).set({ status: taskStatus, doneAt: d.status === "done" ? new Date() : null, doneBy: d.status === "done" ? ctx.user.id : null, resultNotes: d.executionNotes, updatedAt: new Date() }).where(eq(agendaTasks.orderServiceId, d.id));
    await audit(tx, ctx, { action: `service.${d.status}`, entity: "order_services", entityId: d.id });
  });
}
