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
  sellers,
  users,
} from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { checkTaxId, cleanTaxId } from "@/domain/tax-id";
import type { RegistryInfo } from "@/domain/registry";
import { digits, ilikeTerm, pageParams, parseInput, zOptDate, zOptUuid, zText, type Page, q } from "./common";
import { registryFromLookup } from "./cnpj";
import { IMPORT_MAX_ROWS } from "@/domain/customer-import";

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
  document: zText(24).default(""),
  /** PF (CPF) ou PJ (CNPJ). Ponto fixo é sempre PJ quando há documento. */
  personType: z.enum(["pf", "pj"]).optional(),
  phone: zText(20).default(""),
  email: z.union([z.literal(""), z.string().trim().email("E-mail inválido")]).default(""),
  address: addressSchema.default({ street: "", number: "", complement: "", district: "", city: "", state: "", zip: "" }),
  contacts: z.array(z.object({ name: zText(100), role: zText(60).optional(), phone: zText(20).optional() })).default([]),
  /** Só para pessoa jurídica: responsável pela empresa e o endereço dele. */
  responsible: z
    .object({
      name: zText(160).default(""),
      document: zText(24).default(""),
      phone: zText(20).default(""),
      email: z.union([z.literal(""), z.string().trim().email("E-mail do responsável inválido")]).default(""),
      address: addressSchema.omit({ lat: true, lng: true }).default({ street: "", number: "", complement: "", district: "", city: "", state: "", zip: "" }),
    })
    .optional(),
  serviceHours: zText(200).default(""),
  routeDays: z.array(z.number().int().min(0).max(6)).default([]),
  paymentTerms: zText(200).default(""),
  notes: zText(2000).default(""),
  commercialStatus: z.enum(["active", "inactive", "prospect"]).default("active"),
  salesOwnerId: zOptUuid,
  sellerId: zOptUuid,
  partnershipStage: z.string().nullable().optional(),
  funnelStage: z.string().nullable().optional(),
  leadSource: zText(100).default(""),
  lossReason: zText(300).default(""),
  nextContactDate: zOptDate,
  nextAction: zText(300).default(""),
  /** Consulta de CNPJ confirmada no formulário (dados lidos do servidor, não do navegador). */
  registryLookupId: zOptUuid,
  /** Gravar o endereço da consulta como endereço cadastral (padrão: sim). */
  applyRegisteredAddress: z.boolean().default(true),
  /** Inscrição estadual escolhida entre as retornadas pela consulta fiscal. */
  stateRegistration: zText(30).nullish(),
});

export type CustomerInput = z.input<typeof customerSchema>;

export interface CustomerFilters {
  kind?: "fixed" | "event";
  q?: string;
  stage?: string;
  status?: string;
  noReturn?: boolean;
  /** Vendedor que indicou; "none" = clientes sem vendedor. */
  sellerId?: string;
  page?: number;
}

export async function listCustomers(ctx: Ctx, f: CustomerFilters): Promise<Page<typeof customers.$inferSelect & { ownerName: string | null; sellerName: string | null; openOrders: number }>> {
  requireAny(ctx, ["customers.view", "orders.view"]);
  const { page, pageSize, offset } = pageParams(f.page);
  return withUser(ctx.user.id, async (tx) => {
    const conds = [isNull(customers.mergedIntoId)];
    if (f.kind) conds.push(eq(customers.kind, f.kind));
    if (f.status) conds.push(eq(customers.commercialStatus, f.status));
    if (f.stage) conds.push(or(eq(customers.funnelStage, f.stage), eq(customers.partnershipStage, f.stage))!);
    if (f.noReturn) conds.push(sql`(${customers.nextContactDate} is not null and ${customers.nextContactDate} < ${todayISO()})`);
    if (f.sellerId === "none") conds.push(isNull(customers.sellerId));
    else if (f.sellerId && /^[0-9a-f-]{36}$/i.test(f.sellerId)) conds.push(eq(customers.sellerId, f.sellerId));
    if (f.q) {
      const t = ilikeTerm(f.q);
      const words = foldText(f.q).split(" ").filter(Boolean).slice(0, 6);
      const d = digits(f.q);
      const doc = cleanTaxId(f.q).replace(/[^0-9A-Z]/g, "");
      conds.push(
        or(
          words.length ? and(...words.map((w) => or(sql`${foldSql(customers.name)} like ${ilikeTerm(w)}`, sql`${foldSql(customers.legalName)} like ${ilikeTerm(w)}`)!)) : undefined,
          ilike(customers.email, t),
          doc.length >= 3 ? ilike(customers.document, `%${doc}%`) : undefined,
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
        sellerName: sellers.name,
        openOrders: sql<number>`(select count(*)::int from app.orders o where o.customer_id = ${q(customers.id)} and o.status in ('confirmed','dispatched','delivered'))`,
      })
      .from(customers)
      .leftJoin(users, eq(users.id, customers.salesOwnerId))
      .leftJoin(sellers, eq(sellers.id, customers.sellerId))
      .where(where)
      .orderBy(asc(customers.name))
      .limit(pageSize)
      .offset(offset);
    return { rows: rows.map((r) => ({ ...r.c, ownerName: r.ownerName, sellerName: r.sellerName, openOrders: r.openOrders })), total, page, pageSize };
  });
}

/** Quantos clientes do vendedor estão em cada aba (para avisar quando estão na outra). */
export async function sellerCustomerCounts(ctx: Ctx, sellerId: string) {
  requireAny(ctx, ["customers.view", "orders.view"]);
  const cond = sellerId === "none" ? isNull(customers.sellerId) : eq(customers.sellerId, sellerId);
  const rows = await withUser(ctx.user.id, (tx) =>
    tx.select({ kind: customers.kind, n: count() }).from(customers).where(and(isNull(customers.mergedIntoId), cond)).groupBy(customers.kind),
  );
  return { fixed: rows.find((r) => r.kind === "fixed")?.n ?? 0, event: rows.find((r) => r.kind === "event")?.n ?? 0 };
}

/** Deduplicação assistida por documento ou telefone. */
export async function findDuplicates(ctx: Ctx, document: string, phone: string, excludeId?: string | null) {
  const doc = cleanTaxId(document).replace(/[^0-9A-Z]/g, "");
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
  const { registryLookupId, applyRegisteredAddress, stateRegistration, personType, ...rest } = d;
  const document = cleanTaxId(d.document);
  const isPf = personType === "pf" || (!personType && document.length === 11);
  const resp = rest.responsible;
  const respDoc = resp ? cleanTaxId(resp.document) : "";
  if (resp && !isPf && respDoc) {
    const rc = checkTaxId(respDoc, "cpf");
    if (!rc.ok) throw new ValidationError(rc.message, { respDocument: rc.message });
  }
  const values = {
    ...rest,
    // Pessoa física não tem responsável: o endereço é o da residência.
    ...(resp === undefined ? {} : { responsible: isPf ? {} : { ...resp, document: respDoc, phone: digits(resp.phone) } }),
    id: undefined,
    document,
    phone: digits(d.phone),
    funnelStage: d.kind === "event" ? (d.funnelStage ?? "new") : null,
    partnershipStage: d.kind === "fixed" ? (d.partnershipStage ?? "active") : null,
    updatedAt: new Date(),
  };
  return withUser(ctx.user.id, async (tx) => {
    const before = d.id ? (await tx.select().from(customers).where(eq(customers.id, d.id)))[0] : undefined;
    if (d.id && !before) throw new NotFoundError();
    // Documento: valida pelo dígito verificador quando informado ou alterado
    // (cadastros antigos com documento inválido continuam editáveis sem tocá-lo).
    if (document && document !== before?.document) {
      const expect = personType === "pf" ? "cpf" : personType === "pj" ? "cnpj" : undefined;
      const c = checkTaxId(document, expect);
      if (!c.ok) throw new ValidationError(c.message, { document: c.message });
    }
    const reg = await registryValues(tx, ctx, { document, before, registryLookupId, applyRegisteredAddress, stateRegistration });
    Object.assign(values, reg);
    if (d.id) {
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
      await audit(tx, ctx, { action: "customer.update", entity: "customers", entityId: d.id, data: registryLookupId ? { registryLookupId } : null });
      return d.id;
    }
    const [row] = await tx.insert(customers).values({ ...values, createdBy: ctx.user.id }).returning({ id: customers.id });
    await audit(tx, ctx, { action: opts.quick ? "customer.quick_create" : "customer.create", entity: "customers", entityId: row.id, data: registryLookupId ? { registryLookupId } : null });
    return row.id;
  });
}

type CustomerRow = typeof customers.$inferSelect;

/**
 * Endereço cadastral e metadados de consulta. Regra JK: o endereço da CNPJá vai
 * para o endereço cadastral; o endereço de entrega (`address`) só muda pelo
 * formulário (ação explícita "usar também como entrega"). Valores vazios da
 * consulta nunca apagam dados existentes.
 */
async function registryValues(
  tx: Parameters<Parameters<typeof withUser>[1]>[0],
  ctx: Ctx,
  o: { document: string; before?: CustomerRow; registryLookupId: string | null; applyRegisteredAddress: boolean; stateRegistration?: string | null },
): Promise<{ registry?: RegistryInfo | null; registeredAddress?: CustomerRow["registeredAddress"] }> {
  if (o.registryLookupId) {
    requireAny(ctx, ["customers.registry_lookup"]);
    const { info, data } = await registryFromLookup(tx, ctx, o.registryLookupId, o.document, o.stateRegistration);
    const out: { registry: RegistryInfo; registeredAddress?: CustomerRow["registeredAddress"] } = { registry: info };
    if (o.applyRegisteredAddress) {
      const cur = { ...((o.before?.registeredAddress ?? {}) as Record<string, unknown>) };
      const a = data.address;
      for (const [k, v] of Object.entries({ street: a.street, number: a.number, complement: a.complement, district: a.district, city: a.city, state: a.state, zip: a.zip })) {
        if (v) cur[k] = v;
      }
      out.registeredAddress = cur;
    }
    return out;
  }
  if (o.before && o.before.document === o.document) return {}; // documento inalterado: mantém metadados
  if (!o.document) return { registry: null };
  const kind = checkTaxId(o.document);
  return kind.ok && kind.kind === "cnpj" ? { registry: { source: "manual", verification: "check_digit" } } : { registry: null };
}

/** Outros cadastros ativos com o mesmo documento normalizado (sinalização; não altera vínculos). */
export async function documentDuplicates(ctx: Ctx, customerId: string, document: string) {
  requireAny(ctx, ["customers.view", "orders.view"]);
  const doc = cleanTaxId(document);
  if (!doc) return [];
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({ id: customers.id, name: customers.name })
      .from(customers)
      .where(and(eq(customers.document, doc), ne(customers.id, customerId), isNull(customers.mergedIntoId)))
      .limit(5),
  );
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
      .where(and(eq(orders.customerId, id), isNull(orders.deletedAt)))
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
    const [seller] = c.sellerId ? await tx.select({ id: sellers.id, name: sellers.name, active: sellers.active }).from(sellers).where(eq(sellers.id, c.sellerId)) : [];
    return {
      customer: c,
      seller: seller ?? null,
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
      batchId: customerPrices.batchId,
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
    const liters = vars.map((v) => v.liters);
    // Uma gravação para todas as litragens (antes era uma por litragem: lento no celular).
    const prev = await tx
      .update(customerPrices)
      .set({ validTo: new Date(), endedBy: ctx.user.id })
      .where(and(eq(customerPrices.customerId, d.customerId), eq(customerPrices.productId, d.productId), inArray(customerPrices.liters, liters), eq(customerPrices.kind, d.kind), isNull(customerPrices.validTo)))
      .returning({ liters: customerPrices.liters, priceE4: customerPrices.priceE4 });
    await tx.insert(customerPrices).values(
      vars.map((v) => ({
        customerId: d.customerId,
        productId: d.productId,
        variantId: d.kind === "variant" ? v.id : null,
        kind: d.kind,
        liters: v.liters,
        priceE4: d.priceE4,
        batchId,
        createdBy: ctx.user.id,
        reason: d.reason,
      })),
    );
    await audit(tx, ctx, {
      action: "price.customer_change",
      entity: "customer_prices",
      entityId: d.customerId,
      reason: d.reason,
      data: { productId: d.productId, liters, kind: d.kind, before: prev.map((x) => ({ liters: x.liters, priceE4: x.priceE4 })), after: d.priceE4 },
    });
  });
}

/** Ids de um ou vários preços (a tela agrupa as litragens salvas juntas numa linha só). */
function priceIds(ids: string | string[]): string[] {
  const list = (Array.isArray(ids) ? ids : String(ids ?? "").split(",")).map((x) => x.trim()).filter(Boolean);
  if (!list.length || list.length > 50 || list.some((x) => !/^[0-9a-f-]{36}$/i.test(x))) throw new ValidationError("Preço inválido.");
  return list;
}

export async function endCustomerPrice(ctx: Ctx, ids: string | string[], reason: string) {
  requirePerm(ctx, "customers.prices");
  if (!reason?.trim()) throw new ValidationError("Informe o motivo", { reason: "Obrigatório" });
  const list = priceIds(ids);
  await withUser(ctx.user.id, async (tx) => {
    const ps = await tx.select().from(customerPrices).where(and(inArray(customerPrices.id, list), isNull(customerPrices.validTo)));
    if (!ps.length) throw new NotFoundError();
    await tx.update(customerPrices).set({ validTo: new Date(), endedBy: ctx.user.id }).where(inArray(customerPrices.id, ps.map((p) => p.id)));
    await audit(tx, ctx, { action: "price.customer_end", entity: "customer_prices", entityId: ps[0].customerId, reason, data: { priceIds: ps.map((p) => p.id), liters: ps.map((p) => p.liters), priceE4: ps[0].priceE4 } });
  });
}

export async function deleteCustomerPrice(ctx: Ctx, ids: string | string[]) {
  requirePerm(ctx, "customers.prices");
  const list = priceIds(ids);
  await withUser(ctx.user.id, async (tx) => {
    const ps = await tx.select().from(customerPrices).where(inArray(customerPrices.id, list));
    if (!ps.length) throw new NotFoundError();
    await tx.delete(customerPrices).where(inArray(customerPrices.id, ps.map((p) => p.id)));
    await audit(tx, ctx, {
      action: "price.customer_delete",
      entity: "customer_prices",
      entityId: ps[0].customerId,
      data: { prices: ps.map((p) => ({ priceId: p.id, productId: p.productId, liters: p.liters, kind: p.kind, priceE4: p.priceE4, validFrom: p.validFrom, validTo: p.validTo })) },
    });
  });
}

const ACCENTS_FROM = "áàâãäåéèêëíìîïóòôõöúùûüçñ";
const ACCENTS_TO = "aaaaaaeeeeiiiiooooouuuucn";
/** Minúsculas e sem acentos no SQL (sem depender da extensão unaccent). */
const foldSql = (col: unknown) => sql`translate(lower(${col}), ${ACCENTS_FROM}, ${ACCENTS_TO})`;
export function foldText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Busca de clientes por nome, razão social, telefone ou documento; ignora acentos e maiúsculas. */
export async function customerOptions(ctx: Ctx, q: string, kind?: "fixed" | "event", limit = 30) {
  requireAny(ctx, ["customers.view", "orders.create", "orders.view"]);
  const words = foldText(q).split(" ").filter(Boolean).slice(0, 6);
  const d = digits(q);
  const doc = cleanTaxId(q).replace(/[^0-9A-Z]/g, "");
  const textMatch = words.length
    ? and(...words.map((w) => or(sql`${foldSql(customers.name)} like ${ilikeTerm(w)}`, sql`${foldSql(customers.legalName)} like ${ilikeTerm(w)}`)!))
    : undefined;
  const search = q.trim()
    ? or(textMatch, d.length >= 3 ? ilike(customers.phone, `%${d}%`) : undefined, doc.length >= 3 ? ilike(customers.document, `%${doc}%`) : undefined)
    : undefined;
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({ id: customers.id, name: customers.name, legalName: customers.legalName, kind: customers.kind, phone: customers.phone, document: customers.document, address: customers.address, contacts: customers.contacts })
      .from(customers)
      .where(and(isNull(customers.mergedIntoId), kind ? eq(customers.kind, kind) : undefined, search))
      .orderBy(asc(customers.name))
      .limit(limit),
  );
}

/** Todos os clientes (para listas com pesquisa no navegador). */
export async function allCustomerOptions(ctx: Ctx, kind?: "fixed" | "event") {
  return customerOptions(ctx, "", kind, 5000);
}

/** Texto secundário de um cliente na lista: razão social, cidade e telefone. */
export function customerHint(c: { name: string; legalName?: string | null; phone?: string | null; address?: unknown }): string {
  const city = ((c.address ?? {}) as { city?: string }).city;
  return [c.legalName && c.legalName.trim().toUpperCase() !== c.name.trim().toUpperCase() ? c.legalName : "", city, c.phone].filter(Boolean).join(" · ");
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

const registryUpdateSchema = z.object({
  customerId: z.string().uuid(),
  lookupId: z.string().uuid(),
  /** Somente campos cadastrais escolhidos no comparativo; nunca vazios. */
  fields: z
    .object({ legalName: zText(200).optional(), name: zText(160).optional(), phone: zText(20).optional(), email: z.string().trim().email().optional() })
    .default({}),
  applyRegisteredAddress: z.boolean().default(true),
  /** Ação explícita: usar o endereço cadastral também como entrega. */
  useAsDelivery: z.boolean().default(false),
  stateRegistration: zText(30).nullish(),
});

/**
 * Atualização cadastral de um cliente existente a partir de uma consulta de CNPJ.
 * Não toca dados operacionais (endereço de evento/entrega salvo a menos que
 * pedido explicitamente, contatos, preços negociados, condições, observações do CRM)
 * nem pedidos/PDFs históricos (que usam o retrato da confirmação).
 */
export async function updateCustomerRegistry(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "customers.edit");
  requirePerm(ctx, "customers.registry_lookup");
  const d = parseInput(registryUpdateSchema, input);
  return withUser(ctx.user.id, async (tx) => {
    const [c] = await tx.select().from(customers).where(eq(customers.id, d.customerId)).for("update");
    if (!c) throw new NotFoundError("Cliente não encontrado");
    const { info, data } = await registryFromLookup(tx, ctx, d.lookupId, c.document, d.stateRegistration);
    const set: Partial<typeof customers.$inferInsert> = { registry: info, updatedAt: new Date() };
    for (const [k, v] of Object.entries(d.fields)) {
      if (typeof v === "string" && v.trim()) (set as Record<string, unknown>)[k] = k === "phone" ? digits(v) : v.trim();
    }
    const a = data.address;
    const nonEmpty = Object.fromEntries(Object.entries({ street: a.street, number: a.number, complement: a.complement, district: a.district, city: a.city, state: a.state, zip: a.zip }).filter(([, v]) => !!v));
    if (d.applyRegisteredAddress) set.registeredAddress = { ...(c.registeredAddress as Record<string, unknown>), ...nonEmpty };
    if (d.useAsDelivery && Object.keys(nonEmpty).length) set.address = { ...(c.address as Record<string, unknown>), ...nonEmpty, lat: null, lng: null };
    await tx.update(customers).set(set).where(eq(customers.id, c.id));
    await audit(tx, ctx, { action: "customer.registry_update", entity: "customers", entityId: c.id, data: { lookupId: d.lookupId, fields: Object.keys(d.fields), registeredAddress: d.applyRegisteredAddress, useAsDelivery: d.useAsDelivery } });
    return { id: c.id };
  });
}

// ---------------------------------------------------------------------------
// Importação por planilha

export type ImportStatus = "ok" | "duplicate" | "error";
export interface ImportResultRow {
  line: number;
  name: string;
  document: string;
  city: string;
  status: ImportStatus;
  message?: string;
}
export interface ImportResult {
  dryRun: boolean;
  created: number;
  duplicates: number;
  errors: number;
  rows: ImportResultRow[];
}

const importRowSchema = z.object({
  line: z.number().int().min(1),
  kind: z.enum(["fixed", "event"]).optional(),
  name: z.string().max(400).default(""),
  legalName: z.string().max(400).optional(),
  document: z.string().max(60).optional(),
  phone: z.string().max(60).optional(),
  email: z.string().max(300).optional(),
  street: z.string().max(400).optional(),
  number: z.string().max(60).optional(),
  complement: z.string().max(200).optional(),
  district: z.string().max(200).optional(),
  city: z.string().max(200).optional(),
  state: z.string().max(60).optional(),
  zip: z.string().max(30).optional(),
  contactName: z.string().max(200).optional(),
  contactPhone: z.string().max(60).optional(),
  serviceHours: z.string().max(400).optional(),
  paymentTerms: z.string().max(400).optional(),
  leadSource: z.string().max(200).optional(),
  notes: z.string().max(4000).optional(),
  status: z.enum(["active", "inactive", "prospect"]).optional(),
});

const importSchema = z.object({
  defaultKind: z.enum(["fixed", "event"]),
  dryRun: z.boolean().default(true),
  rows: z.array(importRowSchema).min(1, "Nenhum cliente na planilha.").max(IMPORT_MAX_ROWS, `Importe no máximo ${IMPORT_MAX_ROWS} clientes por vez.`),
});

const normName = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Importa clientes de uma planilha. Com `dryRun` só valida e mostra o que
 * acontecerá. Linhas com erro e duplicadas (mesmo CPF/CNPJ, ou mesmo nome e
 * telefone quando não há documento) são ignoradas; as demais são criadas.
 */
export async function importCustomers(ctx: Ctx, input: unknown): Promise<ImportResult> {
  requirePerm(ctx, "customers.edit");
  const { defaultKind, dryRun, rows } = parseInput(importSchema, input);
  return withUser(ctx.user.id, async (tx) => {
    const existing = await tx
      .select({ name: customers.name, document: customers.document, phone: customers.phone })
      .from(customers)
      .where(isNull(customers.mergedIntoId));
    const docs = new Set(existing.filter((c) => c.document).map((c) => c.document));
    const namePhone = new Set(existing.map((c) => `${normName(c.name)}|${c.phone}`));
    // Primeira linha da planilha com cada documento / nome+telefone (repetições dentro do arquivo).
    const seenDoc = new Map<string, number>();
    const seenKey = new Map<string, number>();

    const out: ImportResultRow[] = [];
    const toInsert: { line: number; values: typeof customers.$inferInsert }[] = [];
    for (const r of rows) {
      const document = cleanTaxId(r.document ?? "");
      const base = { line: r.line, name: r.name.trim(), document, city: r.city?.trim() ?? "" };
      const kind = r.kind ?? defaultKind;
      const personType = document ? (document.length === 11 && /^\d+$/.test(document) ? ("pf" as const) : ("pj" as const)) : undefined;
      const parsed = customerSchema.safeParse({
        kind,
        name: r.name,
        legalName: r.legalName ?? "",
        document,
        personType,
        phone: r.phone ?? "",
        email: (r.email ?? "").toLowerCase(),
        address: {
          street: r.street ?? "",
          number: r.number ?? "",
          complement: r.complement ?? "",
          district: r.district ?? "",
          city: r.city ?? "",
          state: (r.state ?? "").toUpperCase(),
          zip: r.zip ?? "",
        },
        contacts: r.contactName ? [{ name: r.contactName, phone: r.contactPhone ?? "" }] : [],
        serviceHours: r.serviceHours ?? "",
        paymentTerms: r.paymentTerms ?? "",
        leadSource: r.leadSource ?? "",
        notes: r.notes ?? "",
        commercialStatus: r.status ?? "active",
      });
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const field = IMPORT_FIELD_LABELS[String(issue?.path.at(-1) ?? "")] ?? "";
        out.push({ ...base, status: "error", message: `${field ? `${field}: ` : ""}${issue?.message ?? "dados inválidos"}` });
        continue;
      }
      const d = parsed.data;
      if (d.address.state && !/^[A-Z]{2}$/.test(d.address.state)) {
        out.push({ ...base, status: "error", message: "UF: use a sigla com 2 letras (ex.: SP)" });
        continue;
      }
      if (document) {
        const c = checkTaxId(document, personType === "pf" ? "cpf" : "cnpj");
        if (!c.ok) {
          out.push({ ...base, status: "error", message: `CPF/CNPJ: ${c.message}` });
          continue;
        }
      }
      const phone = digits(d.phone);
      const key = `${normName(d.name)}|${phone}`;
      const firstLine = document ? seenDoc.get(document) : seenKey.get(key);
      if (firstLine) {
        out.push({ ...base, status: "duplicate", message: `Repetido na planilha (igual à linha ${firstLine})` });
        continue;
      }
      if (document ? docs.has(document) : namePhone.has(key)) {
        out.push({ ...base, status: "duplicate", message: document ? "Já existe cliente com este CPF/CNPJ" : "Já existe cliente com este nome e telefone" });
        continue;
      }
      if (document) seenDoc.set(document, r.line);
      seenKey.set(key, r.line);
      toInsert.push({
        line: r.line,
        values: {
          kind: d.kind,
          name: d.name,
          legalName: d.legalName,
          email: d.email,
          address: d.address,
          contacts: d.contacts,
          serviceHours: d.serviceHours,
          paymentTerms: d.paymentTerms,
          leadSource: d.leadSource,
          notes: d.notes,
          commercialStatus: d.commercialStatus,
          document,
          phone,
          funnelStage: d.kind === "event" ? "new" : null,
          partnershipStage: d.kind === "fixed" ? "active" : null,
          createdBy: ctx.user.id,
          updatedAt: new Date(),
        },
      });
      out.push({ ...base, status: "ok" });
    }

    const created = toInsert.length;
    const duplicates = out.filter((r) => r.status === "duplicate").length;
    const errors = out.filter((r) => r.status === "error").length;
    if (!dryRun && created) {
      const ids: string[] = [];
      for (let i = 0; i < toInsert.length; i += 200) {
        const chunk = toInsert.slice(i, i + 200);
        const res = await tx.insert(customers).values(chunk.map((c) => c.values)).returning({ id: customers.id });
        ids.push(...res.map((x) => x.id));
      }
      await audit(tx, ctx, { action: "customer.import", entity: "customers", entityId: null, data: { created, duplicates, errors, ids } });
    }
    return { dryRun, created, duplicates, errors, rows: out };
  });
}

const IMPORT_FIELD_LABELS: Record<string, string> = {
  name: "Nome",
  legalName: "Razão social",
  document: "CPF/CNPJ",
  phone: "Telefone",
  email: "E-mail",
  street: "Rua",
  number: "Número",
  complement: "Complemento",
  district: "Bairro",
  city: "Cidade",
  state: "UF",
  zip: "CEP",
  serviceHours: "Horário de atendimento",
  paymentTerms: "Condição de pagamento",
  leadSource: "Origem",
  notes: "Observações",
};
