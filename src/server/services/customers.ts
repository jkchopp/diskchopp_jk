import { and, asc, count, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { todayISO } from "@/domain/dates";
import { audit } from "../audit";
import { can, requireAny, requirePerm, type Ctx } from "../context";
import { withUser } from "../db/client";
import {
  agendaTasks,
  charges,
  consignmentLines,
  containerMovements,
  crmTasks,
  customerInteractions,
  customerPrices,
  customers,
  equipment,
  orderItems,
  orderServices,
  orders,
  paymentAllocations,
  productVariants,
  products,
  users,
} from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { digits, ilikeTerm, pageParams, parseInput, zOptDate, zOptUuid, zText, type Page, q } from "./common";

const addressSchema = z.object({
  street: zText(200).optional().default(""),
  number: zText(20).optional().default(""),
  complement: zText(100).optional().default(""),
  district: zText(100).optional().default(""),
  city: zText(100).optional().default(""),
  state: zText(2).optional().default(""),
  zip: zText(12).optional().default(""),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
});

export const customerSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  kind: z.enum(["fixed", "event"]),
  name: zText(160).min(2, "Informe o nome"),
  legalName: zText(200).default(""),
  document: zText(20).default(""),
  phone: zText(20).default(""),
  email: z.union([z.literal(""), z.string().trim().email("E-mail inválido")]).default(""),
  address: addressSchema.default({ street: "", number: "", complement: "", district: "", city: "", state: "", zip: "" }),
  contacts: z.array(z.object({ name: zText(100), role: zText(60).optional(), phone: zText(20).optional() })).default([]),
  serviceHours: zText(200).default(""),
  routeDays: z.array(z.number().int().min(0).max(6)).default([]),
  paymentTerms: zText(200).default(""),
  notes: zText(2000).default(""),
  commercialStatus: z.enum(["active", "inactive", "prospect"]).default("active"),
  salesOwnerId: zOptUuid,
  partnershipStage: z.string().nullable().optional(),
  funnelStage: z.string().nullable().optional(),
  leadSource: zText(100).default(""),
  lossReason: zText(300).default(""),
  nextContactDate: zOptDate,
  nextAction: zText(300).default(""),
});

export type CustomerInput = z.input<typeof customerSchema>;

export interface CustomerFilters {
  kind?: "fixed" | "event";
  q?: string;
  stage?: string;
  status?: string;
  noReturn?: boolean;
  page?: number;
}

export async function listCustomers(ctx: Ctx, f: CustomerFilters): Promise<Page<typeof customers.$inferSelect & { ownerName: string | null; openOrders: number }>> {
  requireAny(ctx, ["customers.view", "orders.view"]);
  const { page, pageSize, offset } = pageParams(f.page);
  return withUser(ctx.user.id, async (tx) => {
    const conds = [isNull(customers.mergedIntoId)];
    if (f.kind) conds.push(eq(customers.kind, f.kind));
    if (f.status) conds.push(eq(customers.commercialStatus, f.status));
    if (f.stage) conds.push(or(eq(customers.funnelStage, f.stage), eq(customers.partnershipStage, f.stage))!);
    if (f.noReturn) conds.push(sql`(${customers.nextContactDate} is not null and ${customers.nextContactDate} < ${todayISO()})`);
    if (f.q) {
      const t = ilikeTerm(f.q);
      const d = digits(f.q);
      conds.push(
        or(
          ilike(customers.name, t),
          ilike(customers.legalName, t),
          ilike(customers.email, t),
          d.length >= 3 ? ilike(customers.document, `%${d}%`) : undefined,
          d.length >= 3 ? ilike(customers.phone, `%${d}%`) : undefined,
        )!,
      );
    }
    const where = and(...conds);
    const [{ total }] = await tx.select({ total: count() }).from(customers).where(where);
    const rows = await tx
      .select({
        c: customers,
        ownerName: users.name,
        openOrders: sql<number>`(select count(*)::int from app.orders o where o.customer_id = ${q(customers.id)} and o.status in ('confirmed','dispatched','delivered'))`,
      })
      .from(customers)
      .leftJoin(users, eq(users.id, customers.salesOwnerId))
      .where(where)
      .orderBy(asc(customers.name))
      .limit(pageSize)
      .offset(offset);
    return { rows: rows.map((r) => ({ ...r.c, ownerName: r.ownerName, openOrders: r.openOrders })), total, page, pageSize };
  });
}

/** Deduplicação assistida por documento ou telefone. */
export async function findDuplicates(ctx: Ctx, document: string, phone: string, excludeId?: string | null) {
  const doc = digits(document);
  const ph = digits(phone);
  if (doc.length < 8 && ph.length < 8) return [];
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({ id: customers.id, name: customers.name, kind: customers.kind, document: customers.document, phone: customers.phone })
      .from(customers)
      .where(
        and(
          isNull(customers.mergedIntoId),
          excludeId ? ne(customers.id, excludeId) : undefined,
          or(doc.length >= 8 ? eq(customers.document, doc) : undefined, ph.length >= 8 ? eq(customers.phone, ph) : undefined),
        ),
      )
      .limit(5),
  );
}

export async function saveCustomer(ctx: Ctx, input: unknown, opts: { quick?: boolean } = {}) {
  if (opts.quick) requireAny(ctx, ["customers.edit", "orders.create"]);
  else requirePerm(ctx, "customers.edit");
  const d = parseInput(customerSchema, input);
  const values = {
    ...d,
    id: undefined,
    document: digits(d.document),
    phone: digits(d.phone),
    funnelStage: d.kind === "event" ? (d.funnelStage ?? "new") : null,
    partnershipStage: d.kind === "fixed" ? (d.partnershipStage ?? "active") : null,
    updatedAt: new Date(),
  };
  return withUser(ctx.user.id, async (tx) => {
    if (d.id) {
      const [before] = await tx.select().from(customers).where(eq(customers.id, d.id));
      if (!before) throw new NotFoundError();
      await tx.update(customers).set(values).where(eq(customers.id, d.id));
      if (before.funnelStage !== values.funnelStage || before.partnershipStage !== values.partnershipStage) {
        await tx.insert(customerInteractions).values({
          customerId: d.id,
          userId: ctx.user.id,
          kind: "note",
          summary: `Etapa alterada: ${before.funnelStage ?? before.partnershipStage ?? "—"} → ${values.funnelStage ?? values.partnershipStage}`,
        });
      }
      await audit(tx, ctx, { action: "customer.update", entity: "customers", entityId: d.id });
      return d.id;
    }
    const [row] = await tx.insert(customers).values({ ...values, createdBy: ctx.user.id }).returning({ id: customers.id });
    await audit(tx, ctx, { action: opts.quick ? "customer.quick_create" : "customer.create", entity: "customers", entityId: row.id });
    return row.id;
  });
}

/** Mescla `sourceId` em `targetId` após confirmação; preserva histórico. */
export async function mergeCustomers(ctx: Ctx, sourceId: string, targetId: string, reason: string) {
  requirePerm(ctx, "customers.merge");
  if (sourceId === targetId) throw new ValidationError("Selecione clientes diferentes.");
  if (!reason?.trim()) throw new ValidationError("Informe o motivo da mesclagem.", { reason: "Obrigatório" });
  return withUser(ctx.user.id, async (tx) => {
    const [src] = await tx.select().from(customers).where(eq(customers.id, sourceId)).for("update");
    const [dst] = await tx.select().from(customers).where(eq(customers.id, targetId)).for("update");
    if (!src || !dst) throw new NotFoundError();
    if (src.mergedIntoId) throw new ValidationError("Cliente de origem já foi mesclado.");
    await tx.update(orders).set({ customerId: targetId }).where(eq(orders.customerId, sourceId));
    await tx.update(charges).set({ customerId: targetId }).where(eq(charges.customerId, sourceId));
    await tx.update(consignmentLines).set({ customerId: targetId }).where(eq(consignmentLines.customerId, sourceId));
    await tx.update(crmTasks).set({ customerId: targetId }).where(eq(crmTasks.customerId, sourceId));
    await tx.update(agendaTasks).set({ customerId: targetId }).where(eq(agendaTasks.customerId, sourceId));
    await tx.update(equipment).set({ currentCustomerId: targetId }).where(eq(equipment.currentCustomerId, sourceId));
    await tx.update(customers).set({ mergedIntoId: targetId, commercialStatus: "inactive", updatedAt: new Date() }).where(eq(customers.id, sourceId));
    await tx.insert(customerInteractions).values({ customerId: targetId, userId: ctx.user.id, kind: "note", summary: `Cadastro "${src.name}" mesclado neste cliente. Motivo: ${reason}` });
    await audit(tx, ctx, { action: "customer.merge", entity: "customers", entityId: targetId, reason, data: { sourceId } });
  });
}

/** Ficha consolidada do cliente; cada seção respeita permissões. */
export async function getCustomer360(ctx: Ctx, id: string) {
  requireAny(ctx, ["customers.view", "orders.view"]);
  return withUser(ctx.user.id, async (tx) => {
    const [c] = await tx.select().from(customers).where(eq(customers.id, id));
    if (!c) throw new NotFoundError("Cliente não encontrado");
    const orderRows = await tx
      .select({ id: orders.id, number: orders.number, status: orders.status, orderDate: orders.orderDate, eventDate: orders.eventDate, dueTotalCents: orders.dueTotalCents, consignedPotentialCents: orders.consignedPotentialCents })
      .from(orders)
      .where(eq(orders.customerId, id))
      .orderBy(desc(orders.orderDate), desc(orders.number))
      .limit(100);
    const valid = orderRows.filter((o) => !["draft", "cancelled"].includes(o.status));
    const litersRows = await tx
      .select({ liters: sql<number>`coalesce(sum(${orderItems.liters} * ${orderItems.quantity}),0)::int`, brand: products.brand })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(products, eq(products.id, orderItems.productId))
      .where(and(eq(orders.customerId, id), inArray(orders.status, ["confirmed", "dispatched", "delivered", "closed"]), ne(orderItems.modality, "bonus")))
      .groupBy(products.brand);
    const totalLiters = litersRows.reduce((a, r) => a + r.liters, 0);
    const dates = valid.map((o) => o.orderDate).sort();
    let frequencyDays: number | null = null;
    if (dates.length >= 2) {
      const first = new Date(dates[0]).getTime();
      const last = new Date(dates[dates.length - 1]).getTime();
      frequencyDays = Math.round((last - first) / 86400000 / (dates.length - 1));
    }
    let receivableCents: number | null = null;
    if (can(ctx, "finance.view") || can(ctx, "orders.view")) {
      const [r] = await tx
        .select({
          open: sql<number>`coalesce(sum(${charges.amountCents} - coalesce((select sum(pa.amount_cents) from app.payment_allocations pa where pa.charge_id = ${q(charges.id)}),0)),0)::int`,
        })
        .from(charges)
        .where(and(eq(charges.customerId, id), isNull(charges.cancelledAt)));
      receivableCents = r?.open ?? 0;
    }
    const consignments = await tx
      .select({
        id: consignmentLines.id,
        orderId: consignmentLines.orderId,
        liters: consignmentLines.liters,
        delivered: consignmentLines.delivered,
        consumed: consignmentLines.consumed,
        returnedOk: consignmentLines.returnedOk,
        returnedLoss: consignmentLines.returnedLoss,
        unitCents: consignmentLines.unitCents,
        deliveredAt: consignmentLines.deliveredAt,
      })
      .from(consignmentLines)
      .where(and(eq(consignmentLines.customerId, id), sql`${consignmentLines.delivered} > ${consignmentLines.consumed} + ${consignmentLines.returnedOk} + ${consignmentLines.returnedLoss}`));
    const containers = await tx
      .select({ liters: containerMovements.liters, qty: sql<number>`sum(${containerMovements.quantity})::int` })
      .from(containerMovements)
      .where(eq(containerMovements.customerId, id))
      .groupBy(containerMovements.liters);
    const fixedEquipment = await tx
      .select({ id: equipment.id, name: equipment.name, code: equipment.code, status: equipment.status, custodySince: equipment.custodySince, expectedReturnDate: equipment.expectedReturnDate })
      .from(equipment)
      .where(eq(equipment.currentCustomerId, id));
    const services = await tx
      .select({ id: orderServices.id, description: orderServices.description, status: orderServices.status, scheduledDate: orderServices.scheduledDate, orderNumber: orders.number })
      .from(orderServices)
      .innerJoin(orders, eq(orders.id, orderServices.orderId))
      .where(eq(orders.customerId, id))
      .orderBy(desc(orderServices.createdAt))
      .limit(50);
    const interactions = can(ctx, "customers.view")
      ? await tx
          .select({ id: customerInteractions.id, kind: customerInteractions.kind, summary: customerInteractions.summary, occurredAt: customerInteractions.occurredAt, data: customerInteractions.data, userName: users.name })
          .from(customerInteractions)
          .leftJoin(users, eq(users.id, customerInteractions.userId))
          .where(eq(customerInteractions.customerId, id))
          .orderBy(desc(customerInteractions.occurredAt))
          .limit(100)
      : [];
    const tasks = can(ctx, "customers.view")
      ? await tx.select().from(crmTasks).where(eq(crmTasks.customerId, id)).orderBy(asc(crmTasks.dueDate))
      : [];
    const prices = can(ctx, "customers.view") ? await listCustomerPricesTx(tx, id) : [];
    const ticketCents = valid.length ? Math.round(valid.reduce((a, o) => a + o.dueTotalCents, 0) / valid.length) : null;
    return {
      customer: c,
      orders: orderRows,
      metrics: {
        lastOrderDate: dates[dates.length - 1] ?? null,
        orderCount: valid.length,
        frequencyDays,
        avgLiters: valid.length ? Math.round(totalLiters / valid.length) : null,
        totalLiters,
        ticketCents,
        receivableCents,
        litersByBrand: litersRows,
      },
      consignments,
      containers: containers.filter((c) => c.qty !== 0),
      fixedEquipment,
      services,
      interactions,
      tasks,
      prices,
    };
  });
}

// ─── Interações, tarefas e funil ───

export async function addInteraction(ctx: Ctx, input: unknown) {
  requireAny(ctx, ["customers.edit", "agenda.execute"]);
  const d = parseInput(
    z.object({
      customerId: z.string().uuid(),
      kind: z.enum(["call", "whatsapp", "visit", "email", "note", "occurrence"]),
      summary: zText(2000).min(2, "Descreva a interação"),
      nextAction: zText(300).optional().default(""),
      nextContactDate: zOptDate,
      visit: z
        .object({ delivered: zText(500).default(""), collected: zText(500).default(""), left: zText(500).default("") })
        .optional()
        .nullable(),
    }),
    input,
  );
  return withUser(ctx.user.id, async (tx) => {
    await tx.insert(customerInteractions).values({ customerId: d.customerId, userId: ctx.user.id, kind: d.kind, summary: d.summary, data: d.visit ? { visit: d.visit } : null });
    const patch: Partial<typeof customers.$inferInsert> = { lastInteractionAt: new Date() };
    if (d.nextAction) patch.nextAction = d.nextAction;
    if (d.nextContactDate) patch.nextContactDate = d.nextContactDate;
    if (can(ctx, "customers.edit")) await tx.update(customers).set(patch).where(eq(customers.id, d.customerId));
  });
}

export async function saveCrmTask(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "customers.edit");
  const d = parseInput(
    z.object({ customerId: zOptUuid, title: zText(200).min(2, "Informe a tarefa"), dueDate: z.string(), assignedTo: zOptUuid }),
    input,
  );
  return withUser(ctx.user.id, async (tx) => {
    const [t] = await tx
      .insert(crmTasks)
      .values({ customerId: d.customerId, title: d.title, dueDate: d.dueDate, assignedTo: d.assignedTo ?? ctx.user.id, createdBy: ctx.user.id })
      .returning({ id: crmTasks.id });
    // Lembrete integrado à agenda.
    await tx.insert(agendaTasks).values({
      kind: "followup",
      source: "crm",
      crmTaskId: t.id,
      title: d.title,
      customerId: d.customerId,
      assignedTo: d.assignedTo ?? ctx.user.id,
      scheduledDate: d.dueDate,
      durationMin: 10,
    });
    return t.id;
  });
}

export async function completeCrmTask(ctx: Ctx, taskId: string) {
  requirePerm(ctx, "customers.edit");
  await withUser(ctx.user.id, async (tx) => {
    await tx.update(crmTasks).set({ doneAt: new Date() }).where(eq(crmTasks.id, taskId));
    await tx.update(agendaTasks).set({ status: "done", doneAt: new Date(), doneBy: ctx.user.id }).where(eq(agendaTasks.crmTaskId, taskId));
  });
}

export async function crmIndicators(ctx: Ctx) {
  requirePerm(ctx, "customers.view");
  const today = todayISO();
  return withUser(ctx.user.id, async (tx) => {
    const [r] = await tx
      .select({
        noReturn: sql<number>`count(*) filter (where ${customers.nextContactDate} < ${today} and ${customers.mergedIntoId} is null)::int`,
        openQuotes: sql<number>`count(*) filter (where ${customers.kind} = 'event' and ${customers.funnelStage} in ('quote','negotiation') and ${customers.mergedIntoId} is null)::int`,
        followupsToday: sql<number>`count(*) filter (where ${customers.nextContactDate} = ${today})::int`,
      })
      .from(customers);
    const [ev] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(orders)
      .where(and(sql`${orders.eventDate} between ${today} and (${today}::date + 14)`, inArray(orders.status, ["confirmed", "dispatched"])));
    return { ...r, upcomingEvents: ev.n };
  });
}

/** Funil de eventuais agrupado por etapa. */
export async function funnel(ctx: Ctx) {
  requirePerm(ctx, "customers.view");
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({ id: customers.id, name: customers.name, stage: customers.funnelStage, nextContactDate: customers.nextContactDate, ownerName: users.name, leadSource: customers.leadSource })
      .from(customers)
      .leftJoin(users, eq(users.id, customers.salesOwnerId))
      .where(and(eq(customers.kind, "event"), isNull(customers.mergedIntoId)))
      .orderBy(asc(customers.nextContactDate)),
  );
}

// ─── Preços negociados ───

async function listCustomerPricesTx(tx: Parameters<Parameters<typeof withUser>[1]>[0], customerId: string) {
  return tx
    .select({
      id: customerPrices.id,
      productId: customerPrices.productId,
      productName: products.name,
      brand: products.brand,
      variantId: customerPrices.variantId,
      kind: customerPrices.kind,
      liters: customerPrices.liters,
      priceE4: customerPrices.priceE4,
      validFrom: customerPrices.validFrom,
      validTo: customerPrices.validTo,
      reason: customerPrices.reason,
      createdByName: users.name,
    })
    .from(customerPrices)
    .innerJoin(products, eq(products.id, customerPrices.productId))
    .leftJoin(users, eq(users.id, customerPrices.createdBy))
    .where(eq(customerPrices.customerId, customerId))
    .orderBy(asc(products.brand), asc(customerPrices.liters), desc(customerPrices.validFrom));
}

export async function listCustomerPrices(ctx: Ctx, customerId: string) {
  requirePerm(ctx, "customers.view");
  return withUser(ctx.user.id, (tx) => listCustomerPricesTx(tx, customerId));
}

const priceSchema = z.object({
  customerId: z.string().uuid(),
  productId: z.string().uuid(),
  liters: z.array(z.number().int().positive()).min(1, "Selecione ao menos uma litragem"),
  priceE4: z.number().int().min(0).max(100_000_000),
  /** product = preço negociado por litro do produto; variant = exceção da litragem */
  kind: z.enum(["product", "variant"]),
  reason: zText(300).min(3, "Informe o motivo"),
});

/**
 * Cadastro em massa: salva o mesmo preço por litro para várias litragens.
 * Encerra a regra vigente (histórico) e cria a nova.
 */
export async function setCustomerPrices(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "customers.prices");
  const d = parseInput(priceSchema, input);
  return withUser(ctx.user.id, async (tx) => {
    const vars = await tx.select().from(productVariants).where(and(eq(productVariants.productId, d.productId), inArray(productVariants.liters, d.liters)));
    if (vars.length !== d.liters.length) throw new ValidationError("Litragem não cadastrada para o produto.");
    const batchId = crypto.randomUUID();
    for (const v of vars) {
      const [prev] = await tx
        .select()
        .from(customerPrices)
        .where(and(eq(customerPrices.customerId, d.customerId), eq(customerPrices.productId, d.productId), eq(customerPrices.liters, v.liters), eq(customerPrices.kind, d.kind), isNull(customerPrices.validTo)))
        .for("update");
      if (prev) await tx.update(customerPrices).set({ validTo: new Date(), endedBy: ctx.user.id }).where(eq(customerPrices.id, prev.id));
      await tx.insert(customerPrices).values({
        customerId: d.customerId,
        productId: d.productId,
        variantId: d.kind === "variant" ? v.id : null,
        kind: d.kind,
        liters: v.liters,
        priceE4: d.priceE4,
        batchId,
        createdBy: ctx.user.id,
        reason: d.reason,
      });
      await audit(tx, ctx, {
        action: "price.customer_change",
        entity: "customer_prices",
        entityId: d.customerId,
        reason: d.reason,
        data: { productId: d.productId, liters: v.liters, kind: d.kind, before: prev?.priceE4 ?? null, after: d.priceE4 },
      });
    }
  });
}

export async function endCustomerPrice(ctx: Ctx, priceId: string, reason: string) {
  requirePerm(ctx, "customers.prices");
  if (!reason?.trim()) throw new ValidationError("Informe o motivo", { reason: "Obrigatório" });
  await withUser(ctx.user.id, async (tx) => {
    const [p] = await tx.select().from(customerPrices).where(and(eq(customerPrices.id, priceId), isNull(customerPrices.validTo)));
    if (!p) throw new NotFoundError();
    await tx.update(customerPrices).set({ validTo: new Date(), endedBy: ctx.user.id }).where(eq(customerPrices.id, priceId));
    await audit(tx, ctx, { action: "price.customer_end", entity: "customer_prices", entityId: p.customerId, reason, data: { priceId, liters: p.liters, priceE4: p.priceE4 } });
  });
}

export async function customerOptions(ctx: Ctx, q: string, kind?: "fixed" | "event") {
  requireAny(ctx, ["customers.view", "orders.create", "orders.view"]);
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({ id: customers.id, name: customers.name, kind: customers.kind, phone: customers.phone, document: customers.document, address: customers.address, contacts: customers.contacts })
      .from(customers)
      .where(and(isNull(customers.mergedIntoId), kind ? eq(customers.kind, kind) : undefined, q ? or(ilike(customers.name, ilikeTerm(q)), ilike(customers.phone, `%${digits(q) || q}%`))! : undefined))
      .orderBy(asc(customers.name))
      .limit(30),
  );
}

export async function paymentsByCustomer(ctx: Ctx, customerId: string) {
  requireAny(ctx, ["finance.view", "orders.view"]);
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({ chargeId: charges.id, description: charges.description, amountCents: charges.amountCents, dueDate: charges.dueDate, paid: sql<number>`coalesce(sum(${paymentAllocations.amountCents}),0)::int` })
      .from(charges)
      .leftJoin(paymentAllocations, eq(paymentAllocations.chargeId, charges.id))
      .where(and(eq(charges.customerId, customerId), isNull(charges.cancelledAt)))
      .groupBy(charges.id)
      .orderBy(desc(charges.createdAt)),
  );
}
