import { PONTE_USER_ID } from "../ponte/ids";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { addDays, todayISO, zonedToInstant } from "@/domain/dates";
import type { OrderStatus } from "@/domain/labels";
import { computeOrderTotals, itemsBelowMargin, TotalsError, type OrderTotals } from "@/domain/order-totals";
import { boletoDueDate, simulateCredit, syncBoletoFeeAddition, BOLETO_FEE_LABEL } from "@/domain/payments";
import type { CustomerKind, Modality, PriceBasis } from "@/domain/pricing";
import { audit } from "../audit";
import { can, requireAny, requirePerm, type Ctx } from "../context";
import { withUser, type Tx } from "../db/client";
import {
  agendaTasks,
  chargeAdjustments,
  charges,
  cogsEntries,
  consignmentLines,
  containerMovements,
  customers,
  equipment,
  equipmentMovements,
  orderEquipment,
  orderItems,
  orderServices,
  orders,
  productVariants,
  products,
  revenueEntries,
  technicalServices,
  users,
  type Address,
} from "../db/schema";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { digits, ilikeTerm, loadSettings, once, pageParams, parseInput, zCents, zOptDate, zOptUuid, zText, zTime, type Settings, q } from "./common";
import { releaseReservation, reserveEquipment } from "./equipment";
import { orderDueSql, orderFinance, orderPaidSql, orderReceivedSql } from "./ledger";
import { quotePrices } from "./products";
import { balancesTx, postMovement, reservedForOrderItem } from "./stock";

// ───────────────────────── Validação de entrada ─────────────────────────

const addressSchema = z
  .object({
    street: zText(200).optional(),
    number: zText(20).optional(),
    complement: zText(100).optional(),
    district: zText(100).optional(),
    city: zText(100).optional(),
    state: zText(2).optional(),
    zip: zText(12).optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
  })
  .default({});

const itemSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  variantId: z.string().uuid("Selecione produto e litragem"),
  modality: z.enum(["sale", "consignment", "bonus"]),
  quantity: z.number().int("Quantidade inteira").min(1, "Mínimo 1").max(10000),
  manual: z
    .object({ basis: z.enum(["liter", "barrel"]), value: z.number().int().min(0).max(100_000_000) })
    .nullable()
    .optional(),
  manualReason: zText(300).optional().nullable(),
  belowMarginReason: zText(300).optional().nullable(),
});

const serviceSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  serviceId: z.string().uuid("Selecione o serviço"),
  description: zText(300).optional().nullable(),
  quantity: z.number().int().min(1).max(1000),
  unitCents: zCents,
  charged: z.boolean(),
  responsibleId: zOptUuid,
  scheduledDate: zOptDate,
  equipmentId: zOptUuid,
});

const equipmentSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  equipmentId: z.string().uuid("Selecione o equipamento"),
  mode: z.enum(["temporary", "fixed"]),
  location: zText(200).optional().default(""),
  responsibleId: zOptUuid,
});

const paymentPlanSchema = z.object({
  method: z.enum(["pix", "cash", "debit", "credit", "boleto", "transfer"]),
  amountCents: zCents,
  installments: z.number().int().min(1).max(24).optional().default(1),
  boleto: z
    .object({
      issueDate: z.string(),
      days: z.number().int().min(0).max(365),
      /** Código de identificação do boleto (texto; preserva zeros à esquerda). */
      idCode: zText(40).optional().default(""),
      /** Linha digitável / código de barras (opcional). */
      code: zText(120).optional().default(""),
      /** Taxa do boleto cobrada do cliente; entra no pedido como acréscimo "Taxa do boleto". */
      feeCents: zCents.optional().default(0),
      dueDateOverride: zOptDate,
      overrideReason: zText(300).optional().nullable(),
    })
    .optional()
    .nullable(),
});

export const orderInputSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  expectedVersion: z.number().int().optional().nullable(),
  customerId: z.string().uuid("Selecione o cliente"),
  orderDate: z.string(),
  eventDate: zOptDate,
  eventStart: zTime,
  eventEnd: zTime,
  eventLocation: zText(300).default(""),
  deliveryAddress: addressSchema,
  deliveryDate: zOptDate,
  deliveryWindowStart: zTime,
  deliveryWindowEnd: zTime,
  pickupDate: zOptDate,
  pickupTime: zTime,
  onsiteContactName: zText(120).default(""),
  onsiteContactPhone: zText(20).default(""),
  driverId: zOptUuid,
  deliveryNotes: zText(2000).default(""),
  internalNotes: zText(2000).default(""),
  deliveryFeeCents: zCents.default(0),
  additions: z.array(z.object({ label: zText(120).min(1, "Identifique o acréscimo"), amountCents: zCents, serviceId: zOptUuid })).default([]),
  discount: z
    .object({ type: z.enum(["amount", "percent"]), value: z.number().int().min(0), base: z.enum(["products", "products_services", "total"]) })
    .nullable()
    .optional(),
  items: z.array(itemSchema).default([]),
  services: z.array(serviceSchema).default([]),
  equipment: z.array(equipmentSchema).default([]),
  paymentPlan: z.array(paymentPlanSchema).default([]),
});

export type OrderInput = z.input<typeof orderInputSchema>;
type ParsedOrder = z.output<typeof orderInputSchema>;

// ───────────────────────── Montagem e cálculo ─────────────────────────

interface BuiltItem {
  id: string | null;
  position: number;
  productId: string;
  variantId: string;
  liters: number;
  modality: Modality;
  quantity: number;
  priceBasis: PriceBasis;
  pricePerLiterE4: number;
  barrelCents: number;
  priceOrigin: string;
  priceRuleRef: string;
  costPerLiterE4: number;
  lineCents: number;
  costCents: number;
  manualBy: string | null;
  manualReason: string | null;
  belowMarginBy: string | null;
  belowMarginReason: string | null;
  productLabel: string;
}

type ExistingItem = typeof orderItems.$inferSelect;

/**
 * Calcula preços e totais. `freezePrices`: pedido confirmado mantém a fotografia
 * comercial dos itens existentes, salvo recálculo explícito.
 */
async function buildOrder(tx: Tx, ctx: Ctx, d: ParsedOrder, customerKind: CustomerKind, existing: ExistingItem[], settings: Settings, freezePrices: boolean) {
  const errors: Record<string, string> = {};
  const quotes = await quotePrices(
    tx,
    d.customerId,
    customerKind,
    d.items.map((it) => ({
      variantId: it.variantId,
      modality: it.modality,
      manual: it.manual ? (it.manual.basis === "liter" ? { basis: "liter", perLiterE4: it.manual.value } : { basis: "barrel", barrelCents: it.manual.value }) : null,
    })),
  );
  const productRows = quotes.length
    ? await tx.select({ id: products.id, brand: products.brand, name: products.name }).from(products).where(inArray(products.id, quotes.map((q) => q.variant.productId)))
    : [];
  const built: BuiltItem[] = d.items.map((it, idx) => {
    const { variant, result } = quotes[idx];
    const prev = it.id ? existing.find((e) => e.id === it.id) : undefined;
    const prod = productRows.find((p) => p.id === variant.productId);
    const label = `${prod?.brand ?? ""} ${prod?.name ?? ""} ${variant.liters} L`.trim();
    const sameManual =
      prev &&
      prev.priceOrigin === "manual" &&
      it.manual &&
      prev.priceBasis === it.manual.basis &&
      (it.manual.basis === "liter" ? prev.pricePerLiterE4 === it.manual.value : prev.barrelCents === it.manual.value);
    if (it.manual && !sameManual && !can(ctx, "pricing.manual") && it.modality !== "bonus") {
      errors[`items.${idx}.manual`] = "Sem permissão para preço manual";
    }
    if (it.manual && !sameManual && it.modality !== "bonus" && !it.manualReason?.trim()) {
      errors[`items.${idx}.manualReason`] = "Informe o motivo do preço manual";
    }
    const frozen = freezePrices && prev && prev.variantId === it.variantId && prev.modality === it.modality && (!it.manual || sameManual);
    let priceBasis: PriceBasis;
    let pricePerLiterE4: number;
    let barrelCents: number;
    let priceOrigin: string;
    let priceRuleRef: string;
    let costPerLiterE4 = variant.costPerLiterE4;
    if (frozen) {
      ({ priceBasis, pricePerLiterE4, barrelCents, priceOrigin, priceRuleRef, costPerLiterE4 } = {
        priceBasis: prev.priceBasis as PriceBasis,
        pricePerLiterE4: prev.pricePerLiterE4,
        barrelCents: prev.barrelCents,
        priceOrigin: prev.priceOrigin,
        priceRuleRef: prev.priceRuleRef,
        costPerLiterE4: prev.costPerLiterE4,
      });
    } else if (result.origin === "missing") {
      errors[`items.${idx}.manual`] = "Sem tabela de preço aplicável: informe valor manual";
      priceBasis = "liter";
      pricePerLiterE4 = 0;
      barrelCents = 0;
      priceOrigin = "missing";
      priceRuleRef = "missing";
    } else {
      ({ basis: priceBasis, perLiterE4: pricePerLiterE4, barrelCents, origin: priceOrigin, ruleRef: priceRuleRef } = result);
    }
    return {
      id: prev ? prev.id : null,
      position: idx,
      productId: variant.productId,
      variantId: variant.id,
      liters: variant.liters,
      modality: it.modality,
      quantity: it.quantity,
      priceBasis,
      pricePerLiterE4,
      barrelCents,
      priceOrigin,
      priceRuleRef,
      costPerLiterE4,
      lineCents: 0,
      costCents: 0,
      manualBy: priceOrigin === "manual" ? (sameManual ? prev!.manualBy : ctx.user.id) : null,
      manualReason: priceOrigin === "manual" ? (it.manualReason ?? prev?.manualReason ?? null) : null,
      belowMarginBy: null,
      belowMarginReason: it.belowMarginReason?.trim() || null,
      productLabel: label,
    };
  });

  // Serviços: preço do cadastro, salvo edição.
  const svcIds = [...new Set(d.services.map((s) => s.serviceId))];
  const svcRows = svcIds.length ? await tx.select().from(technicalServices).where(inArray(technicalServices.id, svcIds)) : [];
  const deliverySvcCharged = d.services.some((s) => s.charged && svcRows.find((r) => r.id === s.serviceId)?.category === "delivery");
  if (deliverySvcCharged && d.deliveryFeeCents > 0) {
    errors.deliveryFeeCents = "Taxa de entrega duplicada: já existe serviço de entrega cobrado";
  }

  let totals: OrderTotals | null = null;
  try {
    totals = computeOrderTotals({
      items: built.map((b) => ({ key: String(b.position), modality: b.modality, quantity: b.quantity, liters: b.liters, barrelCents: b.barrelCents, costPerLiterE4: b.costPerLiterE4 })),
      services: d.services.map((s, i) => ({ key: String(i), serviceId: s.serviceId, charged: s.charged, quantity: s.quantity, unitCents: s.unitCents })),
      deliveryFeeCents: d.deliveryFeeCents,
      additions: d.additions,
      discount: d.discount ?? null,
    });
  } catch (e) {
    if (e instanceof TotalsError) errors.totals = e.message;
    else throw e;
  }
  if (totals) {
    totals.items.forEach((t, i) => {
      built[i].lineCents = t.lineCents;
      built[i].costCents = t.costCents;
    });
    const below = new Set(itemsBelowMargin(totals, settings.minMarginBps).map(Number));
    built.forEach((b, i) => {
      if (!below.has(i) || b.priceOrigin === "missing") return;
      const prev = b.id ? existing.find((e) => e.id === b.id) : undefined;
      const alreadyAuthorized = prev?.belowMarginBy && prev.barrelCents === b.barrelCents && prev.costPerLiterE4 === b.costPerLiterE4;
      if (alreadyAuthorized) {
        b.belowMarginBy = prev!.belowMarginBy;
        b.belowMarginReason = prev!.belowMarginReason;
        return;
      }
      if (!can(ctx, "pricing.below_margin")) {
        errors[`items.${i}.belowMargin`] = `Margem abaixo de ${settings.minMarginBps / 100}%: exige autorização de perfil com permissão`;
      } else if (!b.belowMarginReason) {
        errors[`items.${i}.belowMarginReason`] = "Margem abaixo do mínimo: informe o motivo";
      } else {
        b.belowMarginBy = ctx.user.id;
      }
    });
  }

  // Pagamento combinado: valida crédito e boleto.
  const plan = d.paymentPlan.map((p, i) => {
    if (p.method === "credit") {
      const sim = simulateCredit(p.amountCents, p.installments ?? 1, settings.creditPolicy);
      if (!sim.allowed) errors[`paymentPlan.${i}.installments`] = sim.error ?? sim.pending.join("; ");
      return { ...p, credit: { interestCents: sim.interestCents, totalCustomerCents: sim.totalCustomerCents, feeCents: sim.feeCents, netExpectedCents: sim.netExpectedCents, interestFreeMax: sim.interestFreeMax } };
    }
    if (p.method === "boleto") {
      if (!p.boleto) {
        errors[`paymentPlan.${i}.boleto`] = "Informe emissão e prazo do boleto";
        return p;
      }
      let dueDate: string;
      try {
        dueDate = boletoDueDate(p.boleto.issueDate, p.boleto.days);
      } catch {
        errors[`paymentPlan.${i}.boleto`] = "Data de emissão inválida";
        return p;
      }
      if (p.boleto.dueDateOverride && p.boleto.dueDateOverride !== dueDate) {
        if (!can(ctx, "finance.edit") && !can(ctx, "orders.edit")) errors[`paymentPlan.${i}.boleto`] = "Sem permissão para ajustar vencimento";
        else if (!p.boleto.overrideReason?.trim()) errors[`paymentPlan.${i}.boleto`] = "Informe o motivo do ajuste de vencimento";
        dueDate = p.boleto.dueDateOverride;
      }
      return { ...p, boleto: { ...p.boleto, dueDate } };
    }
    return p;
  });

  if (Object.keys(errors).length) throw new ValidationError("Revise os campos destacados do pedido.", errors);
  return { built, totals: totals!, plan, svcRows };
}

export function equipmentPeriod(d: { deliveryDate: string | null; eventDate: string | null; orderDate: string; deliveryWindowStart: string | null; pickupDate: string | null; pickupTime: string | null }, mode: "temporary" | "fixed") {
  const startDate = d.deliveryDate ?? d.eventDate ?? d.orderDate;
  const start = zonedToInstant(startDate, d.deliveryWindowStart ?? "00:00");
  if (mode === "fixed") return { start, end: null };
  const endDate = d.pickupDate ?? addDays(d.eventDate ?? startDate, 1);
  const end = zonedToInstant(endDate, d.pickupTime ?? "23:59");
  return { start, end: end > start ? end : new Date(start.getTime() + 3600000) };
}

export function totalsSummary(t: OrderTotals) {
  return {
    salesSubtotalCents: t.salesSubtotalCents,
    consignedPotentialCents: t.consignedPotentialCents,
    bonusCostCents: t.bonusCostCents,
    servicesTotalCents: t.servicesTotalCents,
    deliveryFeeCents: t.deliveryFeeCents,
    additionsTotalCents: t.additionsTotalCents,
    discountBaseCents: t.discountBaseCents,
    discountCents: t.discountCents,
    dueTotalCents: t.dueTotalCents,
    saleCostCents: t.saleCostCents,
    consignedCostCents: t.consignedCostCents,
    litersSold: t.litersSold,
    litersConsigned: t.litersConsigned,
    litersBonus: t.litersBonus,
    saleMarginBps: t.saleMargin.marginBps,
    saleMarkupBps: t.saleMargin.markupBps,
    saleProfitCents: t.saleMargin.profitCents,
  };
}

export type OrderTotalsSummary = ReturnType<typeof totalsSummary>;

/**
 * Local do evento = endereço de entrega (são a mesma coisa). O texto fica salvo
 * para listas, busca e painel; pedidos antigos sem endereço mantêm o que tinham.
 */
function eventLocationOf(d: ParsedOrder): string {
  const a = (d.deliveryAddress ?? {}) as Address;
  const first = [a.street?.trim(), a.number?.trim()].filter(Boolean).join(", ");
  const cityUf = [a.city?.trim(), a.state?.trim()].filter(Boolean).join("/");
  const text = [first, a.district?.trim(), cityUf].filter(Boolean).join(" · ");
  return text || d.eventLocation;
}

function headerValues(d: ParsedOrder) {
  return {
    customerId: d.customerId,
    orderDate: d.orderDate,
    eventDate: d.eventDate,
    eventStart: d.eventStart,
    eventEnd: d.eventEnd,
    eventLocation: eventLocationOf(d),
    deliveryAddress: d.deliveryAddress as Address,
    deliveryDate: d.deliveryDate,
    deliveryWindowStart: d.deliveryWindowStart,
    deliveryWindowEnd: d.deliveryWindowEnd,
    pickupDate: d.pickupDate,
    pickupTime: d.pickupTime,
    onsiteContactName: d.onsiteContactName,
    onsiteContactPhone: digits(d.onsiteContactPhone),
    driverId: d.driverId,
    deliveryNotes: d.deliveryNotes,
    internalNotes: d.internalNotes,
    deliveryFeeCents: d.deliveryFeeCents,
    additions: d.additions,
    discountType: d.discount?.type ?? null,
    discountValue: d.discount?.value ?? 0,
    discountBase: d.discount?.base ?? "products",
  };
}

async function writeItems(tx: Tx, orderId: string, built: BuiltItem[], existing: ExistingItem[]) {
  const keep = new Set(built.filter((b) => b.id).map((b) => b.id!));
  const removed = existing.filter((e) => !keep.has(e.id));
  if (removed.length) await tx.delete(orderItems).where(inArray(orderItems.id, removed.map((r) => r.id)));
  const ids: string[] = [];
  for (const b of built) {
    const values = {
      orderId,
      position: b.position,
      productId: b.productId,
      variantId: b.variantId,
      liters: b.liters,
      modality: b.modality,
      quantity: b.quantity,
      priceBasis: b.priceBasis,
      pricePerLiterE4: b.pricePerLiterE4,
      barrelCents: b.barrelCents,
      priceOrigin: b.priceOrigin,
      priceRuleRef: b.priceRuleRef,
      costPerLiterE4: b.costPerLiterE4,
      lineCents: b.lineCents,
      costCents: b.costCents,
      manualBy: b.manualBy,
      manualReason: b.manualReason,
      belowMarginBy: b.belowMarginBy,
      belowMarginReason: b.belowMarginReason,
    };
    if (b.id) {
      await tx.update(orderItems).set(values).where(eq(orderItems.id, b.id));
      ids.push(b.id);
    } else {
      const [r] = await tx.insert(orderItems).values(values).returning({ id: orderItems.id });
      ids.push(r.id);
      b.id = r.id;
    }
  }
  return { ids, removed };
}

async function writeServices(tx: Tx, orderId: string, d: ParsedOrder, svcRows: (typeof technicalServices.$inferSelect)[]) {
  const existing = await tx.select().from(orderServices).where(eq(orderServices.orderId, orderId));
  const keep = new Set(d.services.filter((s) => s.id).map((s) => s.id!));
  const removed = existing.filter((e) => !keep.has(e.id));
  for (const r of removed) {
    if (r.status === "done") throw new ValidationError(`Serviço "${r.description}" já concluído não pode ser removido.`);
    await tx.delete(orderServices).where(eq(orderServices.id, r.id));
    await tx.update(agendaTasks).set({ status: "cancelled", updatedAt: new Date() }).where(and(eq(agendaTasks.orderServiceId, r.id), ne(agendaTasks.status, "done")));
  }
  for (const s of d.services) {
    const svc = svcRows.find((r) => r.id === s.serviceId)!;
    const values = {
      orderId,
      serviceId: s.serviceId,
      description: s.description?.trim() || svc.name,
      quantity: s.quantity,
      unitCents: s.unitCents,
      charged: s.charged,
      responsibleId: s.responsibleId,
      scheduledDate: s.scheduledDate,
      equipmentId: s.equipmentId,
    };
    if (s.id && existing.some((e) => e.id === s.id)) await tx.update(orderServices).set(values).where(eq(orderServices.id, s.id));
    else await tx.insert(orderServices).values(values);
  }
}

async function writeEquipmentLinks(tx: Tx, orderId: string, d: ParsedOrder, reserve: boolean, userId: string) {
  const existing = await tx.select().from(orderEquipment).where(and(eq(orderEquipment.orderId, orderId), ne(orderEquipment.status, "cancelled")));
  const wanted = d.equipment;
  for (const e of existing) {
    const w = wanted.find((x) => x.id === e.id || x.equipmentId === e.equipmentId);
    const period = w ? equipmentPeriod(d, w.mode) : null;
    const changed = !w || w.mode !== e.mode || period!.start.getTime() !== e.startAt.getTime() || (period!.end?.getTime() ?? null) !== (e.endAt?.getTime() ?? null);
    if (!changed) {
      await tx.update(orderEquipment).set({ location: w!.location, responsibleId: w!.responsibleId }).where(eq(orderEquipment.id, e.id));
      continue;
    }
    if (["out", "fixed"].includes(e.status)) throw new ValidationError("Equipamento já entregue: registre a retirada pelo módulo de equipamentos.");
    if (e.reservationId) await releaseReservation(tx, userId, e.reservationId, orderId);
    await tx.update(orderEquipment).set({ status: "cancelled" }).where(eq(orderEquipment.id, e.id));
  }
  const current = await tx.select().from(orderEquipment).where(and(eq(orderEquipment.orderId, orderId), ne(orderEquipment.status, "cancelled")));
  for (const w of wanted) {
    if (current.some((c) => c.equipmentId === w.equipmentId)) continue;
    const { start, end } = equipmentPeriod(d, w.mode);
    let reservationId: string | null = null;
    if (reserve) reservationId = await reserveEquipment(tx, userId, { equipmentId: w.equipmentId, orderId, mode: w.mode, start, end });
    await tx.insert(orderEquipment).values({ orderId, equipmentId: w.equipmentId, mode: w.mode, startAt: start, endAt: end, location: w.location, responsibleId: w.responsibleId, reservationId, status: reserve ? "reserved" : "planned" });
  }
}

// ───────────────────────── Salvar (rascunho ou edição) ─────────────────────────

export async function saveOrder(ctx: Ctx, input: unknown): Promise<{ id: string; number: number }> {
  const d = parseInput(orderInputSchema, input);
  d.additions = syncBoletoFeeAddition(d.additions, d.paymentPlan, (amountCents) => ({ label: BOLETO_FEE_LABEL, amountCents, serviceId: null }));
  if (d.id) requirePerm(ctx, "orders.edit");
  else requirePerm(ctx, "orders.create");
  return withUser(ctx.user.id, async (tx) => {
    const settings = await loadSettings(tx);
    const [cust] = await tx.select().from(customers).where(eq(customers.id, d.customerId));
    if (!cust) throw new ValidationError("Cliente não encontrado", { customerId: "Selecione um cliente válido" });
    if (cust.mergedIntoId) throw new ValidationError("Cliente foi mesclado em outro cadastro", { customerId: "Cadastro mesclado" });
    const kind = cust.kind as CustomerKind;

    if (!d.id) {
      const { built, totals, plan, svcRows } = await buildOrder(tx, ctx, d, kind, [], settings, false);
      const [o] = await tx
        .insert(orders)
        .values({ ...headerValues(d), customerKind: kind, status: "draft", totals: totalsSummary(totals), dueTotalCents: totals.dueTotalCents, consignedPotentialCents: totals.consignedPotentialCents, paymentPlan: plan, createdBy: ctx.user.id })
        .returning({ id: orders.id, number: orders.number });
      await writeItems(tx, o.id, built, []);
      await writeServices(tx, o.id, d, svcRows);
      await writeEquipmentLinks(tx, o.id, d, false, ctx.user.id);
      await audit(tx, ctx, { action: "order.create", entity: "orders", entityId: o.id, data: { number: o.number } });
      return o;
    }

    const [o] = await tx.select().from(orders).where(eq(orders.id, d.id)).for("update");
    if (!o) throw new NotFoundError("Pedido não encontrado");
    if (d.expectedVersion && d.expectedVersion !== o.version) {
      throw new ConflictError("O pedido foi alterado por outra pessoa. Recarregue antes de salvar.");
    }
    const status = o.status as OrderStatus;
    if (status === "cancelled" || status === "closed") throw new ConflictError("Pedido encerrado ou cancelado não pode ser editado.");
    const existing = await tx.select().from(orderItems).where(eq(orderItems.orderId, o.id)).orderBy(asc(orderItems.position));

    if (status === "dispatched" || status === "delivered") {
      // Após a expedição: itens, preços e equipamentos ficam travados (movimentação física registrada).
      const changedItems =
        d.items.length !== existing.length ||
        d.items.some((it) => {
          const e = existing.find((x) => x.id === it.id);
          return !e || e.variantId !== it.variantId || e.quantity !== it.quantity || e.modality !== it.modality;
        });
      if (changedItems) throw new ValidationError("Itens já expedidos não podem ser alterados. Registre devoluções/consumos ou cancele com devolução.");
      await tx
        .update(orders)
        .set({
          eventLocation: eventLocationOf(d),
          deliveryAddress: d.deliveryAddress as Address,
          pickupDate: d.pickupDate,
          pickupTime: d.pickupTime,
          onsiteContactName: d.onsiteContactName,
          onsiteContactPhone: digits(d.onsiteContactPhone),
          driverId: d.driverId,
          deliveryNotes: d.deliveryNotes,
          internalNotes: d.internalNotes,
          version: o.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, o.id));
      await syncTasks(tx, o.id, ctx);
      await audit(tx, ctx, { action: "order.edit_after_dispatch", entity: "orders", entityId: o.id });
      return { id: o.id, number: o.number };
    }

    if (o.customerId !== d.customerId && status !== "draft") throw new ValidationError("Cliente de pedido confirmado não pode ser trocado.", { customerId: "Bloqueado" });
    const confirmed = status === "confirmed";
    const { built, totals, plan, svcRows } = await buildOrder(tx, ctx, d, kind, existing, settings, confirmed);
    const beforeDue = o.dueTotalCents;
    await tx
      .update(orders)
      .set({ ...headerValues(d), customerKind: kind, totals: totalsSummary(totals), dueTotalCents: totals.dueTotalCents, consignedPotentialCents: totals.consignedPotentialCents, paymentPlan: plan, version: o.version + 1, updatedAt: new Date() })
      .where(eq(orders.id, o.id));
    const { removed } = await writeItems(tx, o.id, built, existing);
    await writeServices(tx, o.id, d, svcRows);
    await writeEquipmentLinks(tx, o.id, d, confirmed, ctx.user.id);
    if (confirmed) {
      // Reservas: libera removidos e ajusta a diferença de quantidade (livro preserva histórico).
      for (const r of removed) {
        const open = await reservedForOrderItem(tx, r.id);
        if (open) await postMovement(tx, ctx.user.id, { variantId: r.variantId, kind: "unreserve", reservedDelta: -open, orderId: o.id, orderItemId: r.id, reason: "Item removido do pedido" });
      }
      for (const b of built) {
        const open = await reservedForOrderItem(tx, b.id!);
        const prev = existing.find((e) => e.id === b.id);
        if (prev && prev.variantId !== b.variantId && open) {
          await postMovement(tx, ctx.user.id, { variantId: prev.variantId, kind: "unreserve", reservedDelta: -open, orderId: o.id, orderItemId: b.id, reason: "Produto alterado" });
          await postMovement(tx, ctx.user.id, { variantId: b.variantId, kind: "reserve", reservedDelta: b.quantity, orderId: o.id, orderItemId: b.id, reason: "Produto alterado" });
        } else if (open !== b.quantity) {
          await postMovement(tx, ctx.user.id, { variantId: b.variantId, kind: b.quantity > open ? "reserve" : "unreserve", reservedDelta: b.quantity - open, orderId: o.id, orderItemId: b.id, reason: "Quantidade alterada" });
        }
      }
      await adjustMainCharge(tx, ctx, o.id, totals.dueTotalCents, plan, "Edição do pedido confirmado");
      await syncTasks(tx, o.id, ctx);
    }
    await audit(tx, ctx, {
      action: confirmed ? "order.edit_confirmed" : "order.update",
      entity: "orders",
      entityId: o.id,
      data: confirmed ? { dueBefore: beforeDue, dueAfter: totals.dueTotalCents, removedItems: removed.length } : null,
    });
    return { id: o.id, number: o.number };
  });
}

function chargeDue(o: { deliveryDate: string | null; eventDate: string | null; orderDate: string }, plan: unknown[]) {
  const boleto = (plan as { method: string; boleto?: { dueDate?: string; code?: string; idCode?: string } }[]).find((p) => p.method === "boleto" && p.boleto?.dueDate);
  return { dueDate: boleto?.boleto?.dueDate ?? o.deliveryDate ?? o.eventDate ?? o.orderDate, boletoCode: boleto?.boleto?.idCode?.trim() || boleto?.boleto?.code || null };
}

async function adjustMainCharge(tx: Tx, ctx: Ctx, orderId: string, newCents: number, plan: unknown[], reason: string) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
  const [ch] = await tx.select().from(charges).where(and(eq(charges.orderId, orderId), eq(charges.kind, "order"), isNull(charges.cancelledAt))).for("update");
  const due = chargeDue(o, plan);
  if (!ch) return;
  if (ch.amountCents !== newCents) {
    await tx.insert(chargeAdjustments).values({ chargeId: ch.id, previousCents: ch.amountCents, newCents, reason, userId: ctx.user.id });
    await audit(tx, ctx, { action: "charge.adjust", entity: "charges", entityId: ch.id, reason, data: { before: ch.amountCents, after: newCents } });
  }
  await tx.update(charges).set({ amountCents: newCents, dueDate: due.dueDate, boletoCode: due.boletoCode }).where(eq(charges.id, ch.id));
}

// ───────────────────────── Agenda vinculada ─────────────────────────

const SERVICE_TASK_KIND: Record<string, string> = {
  installation: "installation",
  uninstallation: "uninstallation",
  sanitization: "sanitization",
  maintenance: "maintenance",
};

/** Cria/atualiza compromissos do pedido preservando atribuições e etapas concluídas. */
export async function syncTasks(tx: Tx, orderId: string, ctx: Ctx) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
  const [cust] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, o.customerId));
  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const svcs = await tx.select({ s: orderServices, category: technicalServices.category }).from(orderServices).innerJoin(technicalServices, eq(technicalServices.id, orderServices.serviceId)).where(eq(orderServices.orderId, orderId));
  const eqs = await tx.select().from(orderEquipment).where(and(eq(orderEquipment.orderId, orderId), ne(orderEquipment.status, "cancelled")));
  const existing = await tx.select().from(agendaTasks).where(eq(agendaTasks.orderId, orderId));
  const deliveryDate = o.deliveryDate ?? o.eventDate ?? o.orderDate;
  const needsPickup = !!o.pickupDate || items.some((i) => i.modality === "consignment") || eqs.some((e) => e.mode === "temporary");
  const base = { orderId, customerId: o.customerId, address: o.deliveryAddress, notes: o.deliveryNotes, source: "order" as const };

  type Wanted = { key: string; kind: string; title: string; scheduledDate: string; windowStart: string | null; windowEnd: string | null; assignedTo: string | null; orderServiceId?: string | null; orderEquipmentId?: string | null; equipmentId?: string | null; durationMin: number };
  const wanted: Wanted[] = [
    { key: "delivery", kind: "delivery", title: `Entrega pedido #${o.number} — ${cust?.name ?? ""}`, scheduledDate: deliveryDate, windowStart: o.deliveryWindowStart, windowEnd: o.deliveryWindowEnd, assignedTo: o.driverId, durationMin: 20 },
  ];
  if (needsPickup) {
    wanted.push({ key: "pickup", kind: "pickup", title: `Recolha pedido #${o.number} — ${cust?.name ?? ""}`, scheduledDate: o.pickupDate ?? addDays(o.eventDate ?? deliveryDate, 1), windowStart: o.pickupTime, windowEnd: null, assignedTo: o.driverId, durationMin: 20 });
  }
  for (const { s, category } of svcs) {
    const kind = SERVICE_TASK_KIND[category];
    if (!kind) continue;
    wanted.push({ key: `svc:${s.id}`, kind, title: `${s.description} — pedido #${o.number}`, scheduledDate: s.scheduledDate ?? deliveryDate, windowStart: null, windowEnd: null, assignedTo: s.responsibleId ?? o.driverId, orderServiceId: s.id, equipmentId: s.equipmentId, durationMin: 30 });
  }
  for (const e of eqs) {
    if (e.mode === "fixed" && e.endAt) {
      wanted.push({ key: `eq:${e.id}`, kind: "equipment_pickup", title: `Retirada de equipamento — pedido #${o.number}`, scheduledDate: e.endAt.toISOString().slice(0, 10), windowStart: null, windowEnd: null, assignedTo: e.responsibleId ?? o.driverId, orderEquipmentId: e.id, equipmentId: e.equipmentId, durationMin: 20 });
    }
  }
  const keyOf = (t: typeof agendaTasks.$inferSelect) =>
    t.orderServiceId ? `svc:${t.orderServiceId}` : t.orderEquipmentId ? `eq:${t.orderEquipmentId}` : t.kind;
  for (const w of wanted) {
    const ex = existing.find((t) => keyOf(t) === w.key && t.status !== "cancelled");
    const values = { ...base, kind: w.kind, title: w.title, scheduledDate: w.scheduledDate, windowStart: w.windowStart, windowEnd: w.windowEnd, orderServiceId: w.orderServiceId ?? null, orderEquipmentId: w.orderEquipmentId ?? null, equipmentId: w.equipmentId ?? null, durationMin: w.durationMin, updatedAt: new Date() };
    if (ex) {
      if (ex.status === "done") continue;
      // Preserva atribuição manual (rota) quando o pedido não define entregador.
      await tx.update(agendaTasks).set({ ...values, assignedTo: w.assignedTo ?? ex.assignedTo }).where(eq(agendaTasks.id, ex.id));
    } else {
      await tx.insert(agendaTasks).values({ ...values, assignedTo: w.assignedTo });
    }
  }
  for (const t of existing) {
    if (t.status === "done" || t.status === "cancelled") continue;
    if (!wanted.some((w) => w.key === keyOf(t))) {
      await tx.update(agendaTasks).set({ status: "cancelled", updatedAt: new Date() }).where(eq(agendaTasks.id, t.id));
    }
  }
  void ctx;
}

// ───────────────────────── Confirmação ─────────────────────────

/** Confirma: grava a fotografia comercial, reserva estoque/equipamentos, gera cobrança e agenda. */
export async function confirmOrder(ctx: Ctx, orderId: string, idempotencyKey?: string | null) {
  requireAny(ctx, ["orders.create", "orders.edit"]);
  return withUser(ctx.user.id, async (tx) => {
    const { result } = await once(tx, idempotencyKey, "order.confirm", ctx.user.id, async () => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      if (!o) throw new NotFoundError("Pedido não encontrado");
      if (o.status !== "draft") {
        if (o.status === "confirmed") return { status: o.status, already: true };
        throw new ConflictError("Somente rascunhos podem ser confirmados.");
      }
      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.position));
      if (items.length === 0) throw new ValidationError("Inclua ao menos um produto antes de confirmar.");
      const missing = items.filter((i) => i.priceOrigin === "missing");
      if (missing.length) throw new ValidationError("Há itens sem preço. Informe valor manual autorizado.");
      const settings = await loadSettings(tx);
      const prodRows = await tx.select().from(products).where(inArray(products.id, items.map((i) => i.productId)));
      const ruleVersion = `margin:${settings.minMarginBps}`;
      for (const it of items) {
        const p = prodRows.find((x) => x.id === it.productId)!;
        await tx
          .update(orderItems)
          .set({
            snapshot: {
              brand: p.brand,
              productName: p.name,
              beerType: p.beerType,
              liters: it.liters,
              modality: it.modality,
              quantity: it.quantity,
              costPerLiterE4: it.costPerLiterE4,
              pricePerLiterE4: it.pricePerLiterE4,
              barrelCents: it.barrelCents,
              priceBasis: it.priceBasis,
              priceOrigin: it.priceOrigin,
              priceRuleRef: it.priceRuleRef,
              ruleVersion,
              orderDiscount: { type: o.discountType, value: o.discountValue, base: o.discountBase },
              manualBy: it.manualBy,
              belowMarginBy: it.belowMarginBy,
              confirmedAt: new Date().toISOString(),
            },
          })
          .where(eq(orderItems.id, it.id));
        await postMovement(tx, ctx.user.id, { variantId: it.variantId, kind: "reserve", reservedDelta: it.quantity, orderId, orderItemId: it.id, reason: `Confirmação do pedido #${o.number}`, idempotencyKey: `reserve:${it.id}` });
      }
      // Equipamentos
      const links = await tx.select().from(orderEquipment).where(and(eq(orderEquipment.orderId, orderId), eq(orderEquipment.status, "planned")));
      for (const l of links) {
        const rid = await reserveEquipment(tx, ctx.user.id, { equipmentId: l.equipmentId, orderId, mode: l.mode as "temporary" | "fixed", start: l.startAt, end: l.endAt });
        await tx.update(orderEquipment).set({ reservationId: rid, status: "reserved" }).where(eq(orderEquipment.id, l.id));
      }
      // Cobrança da parte exigível (consignação só após consumo).
      const due = chargeDue(o, o.paymentPlan as unknown[]);
      await tx.insert(charges).values({
        orderId,
        customerId: o.customerId,
        kind: "order",
        description: `Pedido #${o.number}`,
        amountCents: o.dueTotalCents,
        dueDate: due.dueDate,
        boletoCode: due.boletoCode,
        competenceDate: o.orderDate,
        createdBy: ctx.user.id,
      });
      // Retrato do cliente: PDF e histórico não mudam com atualizações cadastrais posteriores.
      const [c] = await tx.select().from(customers).where(eq(customers.id, o.customerId));
      const customerSnapshot = c
        ? { name: c.name, legalName: c.legalName, document: c.document, phone: c.phone, email: c.email, address: c.address as Record<string, unknown>, capturedAt: new Date().toISOString() }
        : null;
      await tx.update(orders).set({ status: "confirmed", confirmedAt: new Date(), confirmedBy: ctx.user.id, customerSnapshot, version: o.version + 1, updatedAt: new Date() }).where(eq(orders.id, orderId));
      await syncTasks(tx, orderId, ctx);
      await audit(tx, ctx, { action: "order.confirm", entity: "orders", entityId: orderId, data: { dueTotalCents: o.dueTotalCents, consignedPotentialCents: o.consignedPotentialCents } });
      return { status: "confirmed", already: false };
    });
    return result;
  });
}

// ───────────────────────── Expedição e entrega ─────────────────────────

const DISPATCH_KIND: Record<Modality, string> = { sale: "dispatch_sale", consignment: "dispatch_consignment", bonus: "dispatch_bonus" };

/** Converte reservas em saída física; reconhece custo (venda/bonificação) e receita da venda. */
export async function dispatchOrder(ctx: Ctx, orderId: string, idempotencyKey?: string | null) {
  requirePerm(ctx, "orders.dispatch");
  return withUser(ctx.user.id, async (tx) => {
    const { result } = await once(tx, idempotencyKey, "order.dispatch", ctx.user.id, async () => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      if (!o) throw new NotFoundError("Pedido não encontrado");
      if (o.status !== "confirmed") {
        if (["dispatched", "delivered", "closed"].includes(o.status)) return { already: true, negative: [] as string[] };
        throw new ConflictError("Somente pedidos confirmados podem ser expedidos.");
      }
      const settings = await loadSettings(tx);
      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
      const today = todayISO();
      for (const it of items) {
        const open = await reservedForOrderItem(tx, it.id);
        await postMovement(tx, ctx.user.id, {
          variantId: it.variantId,
          kind: DISPATCH_KIND[it.modality as Modality],
          physicalDelta: -it.quantity,
          reservedDelta: -open,
          orderId,
          orderItemId: it.id,
          reason: `Expedição do pedido #${o.number}`,
          idempotencyKey: `dispatch:${it.id}`,
        });
        if (settings.containersEnabled) {
          await tx.insert(containerMovements).values({ liters: it.liters, kind: "out", quantity: it.quantity, customerId: o.customerId, orderId, userId: ctx.user.id, idempotencyKey: `container-out:${it.id}` });
        }
        if (it.modality === "consignment") {
          await tx.insert(consignmentLines).values({
            orderId,
            orderItemId: it.id,
            customerId: o.customerId,
            variantId: it.variantId,
            liters: it.liters,
            unitCents: it.barrelCents,
            costPerLiterE4: it.costPerLiterE4,
            delivered: it.quantity,
            deliveredAt: new Date(),
            expectedPickupDate: o.pickupDate ?? (o.eventDate ? addDays(o.eventDate, 1) : null),
          });
        } else {
          await tx.insert(cogsEntries).values({ orderId, orderItemId: it.id, kind: it.modality, quantity: it.quantity, liters: it.liters * it.quantity, costCents: it.costCents, recognizedOn: today });
          if (it.modality === "sale") {
            await tx.insert(revenueEntries).values({ orderId, orderItemId: it.id, kind: "sale", amountCents: it.lineCents, recognizedOn: today });
          }
        }
      }
      const t = o.totals as OrderTotalsSummary;
      const extra: { kind: string; amount: number }[] = [
        { kind: "service", amount: t.servicesTotalCents },
        { kind: "fee", amount: t.deliveryFeeCents + t.additionsTotalCents },
        { kind: "discount", amount: -t.discountCents },
      ];
      for (const e of extra) if (e.amount) await tx.insert(revenueEntries).values({ orderId, kind: e.kind, amountCents: e.amount, recognizedOn: today });

      const links = await tx.select().from(orderEquipment).where(and(eq(orderEquipment.orderId, orderId), eq(orderEquipment.status, "reserved")));
      for (const l of links) {
        const [e] = await tx.select().from(equipment).where(eq(equipment.id, l.equipmentId)).for("update");
        const to = l.mode === "fixed" ? "fixed_at_customer" : "at_event";
        await tx
          .update(equipment)
          .set({ status: to, currentCustomerId: o.customerId, currentOrderId: orderId, currentLocation: l.location || o.eventLocation || "Cliente", custodySince: new Date(), expectedReturnDate: l.endAt ? l.endAt.toISOString().slice(0, 10) : null, responsibleUserId: l.responsibleId, version: e.version + 1, updatedAt: new Date() })
          .where(eq(equipment.id, e.id));
        await tx.insert(equipmentMovements).values({ equipmentId: e.id, kind: l.mode === "fixed" ? "fix" : "checkout", orderId, customerId: o.customerId, fromStatus: e.status, toStatus: to, location: l.location || null, responsibleUserId: l.responsibleId, userId: ctx.user.id });
        await tx.update(orderEquipment).set({ status: l.mode === "fixed" ? "fixed" : "out" }).where(eq(orderEquipment.id, l.id));
      }
      const bal = await balancesTx(tx, items.map((i) => i.variantId));
      const negative = bal.filter((b) => b.physical < 0).map((b) => `${b.brand} ${b.productName} ${b.liters} L`);
      if (negative.length && !settings.allowNegativeStock) throw new ConflictError(`Estoque insuficiente: ${negative.join(", ")}`);
      await tx.update(orders).set({ status: "dispatched", dispatchedAt: new Date(), version: o.version + 1, updatedAt: new Date() }).where(eq(orders.id, orderId));
      await audit(tx, ctx, { action: "order.dispatch", entity: "orders", entityId: orderId, data: negative.length ? { negativeStock: negative } : null });
      return { already: false, negative };
    });
    return result;
  });
}

export async function deliverOrder(ctx: Ctx, orderId: string, notes?: string) {
  requirePerm(ctx, "orders.dispatch");
  return withUser(ctx.user.id, async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!o) throw new NotFoundError();
    if (!can(ctx, "orders.view") && o.driverId !== ctx.user.id) {
      const [t] = await tx.select({ id: agendaTasks.id }).from(agendaTasks).where(and(eq(agendaTasks.orderId, orderId), eq(agendaTasks.assignedTo, ctx.user.id)));
      if (!t) throw new ForbiddenError();
    }
    if (o.status === "delivered") return;
    if (o.status !== "dispatched") throw new ConflictError("Registre a expedição antes da entrega.");
    await tx.update(orders).set({ status: "delivered", deliveredAt: new Date(), version: o.version + 1, updatedAt: new Date() }).where(eq(orders.id, orderId));
    await tx
      .update(agendaTasks)
      .set({ status: "done", doneAt: new Date(), doneBy: ctx.user.id, resultNotes: notes ?? "" })
      .where(and(eq(agendaTasks.orderId, orderId), eq(agendaTasks.kind, "delivery"), ne(agendaTasks.status, "done"), ne(agendaTasks.status, "cancelled")));
    await audit(tx, ctx, { action: "order.deliver", entity: "orders", entityId: orderId });
  });
}

/** Encerramento operacional: entregue + pago + consignações e recolhas resolvidas. */
export async function closureCheck(tx: Tx, orderId: string) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
  const fin = await orderFinance(tx, orderId);
  const lines = await tx.select().from(consignmentLines).where(eq(consignmentLines.orderId, orderId));
  const pendingCons = lines.reduce((a, l) => a + (l.delivered - l.consumed - l.returnedOk - l.returnedLoss), 0);
  const eqOut = await tx.select({ id: orderEquipment.id }).from(orderEquipment).where(and(eq(orderEquipment.orderId, orderId), eq(orderEquipment.status, "out")));
  const openTasks = await tx.select({ id: agendaTasks.id, kind: agendaTasks.kind }).from(agendaTasks).where(and(eq(agendaTasks.orderId, orderId), inArray(agendaTasks.status, ["planned", "in_progress"])));
  const blockers: string[] = [];
  if (o.status !== "delivered") blockers.push("Pedido ainda não entregue");
  if (fin.openCents > 0) blockers.push("Saldo exigível em aberto");
  if (fin.excessCents > 0) blockers.push("Valor excedente a regularizar/devolver");
  if (pendingCons > 0) blockers.push(`${pendingCons} barril(is) consignado(s) pendente(s)`);
  if (eqOut.length) blockers.push("Equipamento temporário não recolhido");
  if (openTasks.length) blockers.push(`${openTasks.length} tarefa(s) de agenda em aberto`);
  return { closable: blockers.length === 0, blockers };
}

export async function closeOrder(ctx: Ctx, orderId: string) {
  requireAny(ctx, ["orders.edit", "finance.payment_register"]);
  return withUser(ctx.user.id, async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!o) throw new NotFoundError();
    const check = await closureCheck(tx, orderId);
    if (!check.closable) throw new ConflictError(`Não é possível encerrar: ${check.blockers.join("; ")}.`);
    await tx.update(orders).set({ status: "closed", closedAt: new Date(), version: o.version + 1 }).where(eq(orders.id, orderId));
    await audit(tx, ctx, { action: "order.close", entity: "orders", entityId: orderId });
  });
}

// ───────────────────────── Exclusão, cancelamento e recálculo ─────────────────────────

export async function deleteDraft(ctx: Ctx, orderId: string) {
  requirePerm(ctx, "orders.cancel");
  return withUser(ctx.user.id, async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!o) throw new NotFoundError();
    if (o.status !== "draft") throw new ConflictError("Somente rascunhos podem ser excluídos. Use o cancelamento.");
    await tx.delete(agendaTasks).where(eq(agendaTasks.orderId, orderId));
    await tx.delete(orders).where(eq(orders.id, orderId));
    await audit(tx, ctx, { action: "order.delete_draft", entity: "orders", entityId: orderId, data: { number: o.number } });
  });
}

const deleteSchema = z.object({ reason: zText(500).min(3, "Informe o motivo da exclusão") });

/**
 * Exclui um pedido. Rascunho: apagado de vez. Confirmado: cancelado (libera
 * reservas, equipamentos, cobrança e agenda) e excluído. Cancelado: excluído.
 * Expedido/entregue precisa ser cancelado antes, informando o que voltou.
 * A exclusão é lógica: o pedido some das listas, mas os lançamentos imutáveis
 * de estoque e financeiro continuam no histórico e na auditoria.
 */
export async function deleteOrder(ctx: Ctx, orderId: string, input: unknown) {
  requirePerm(ctx, "orders.cancel");
  const { reason } = parseInput(deleteSchema, input);
  const [o0] = await withUser(ctx.user.id, (tx) => tx.select({ status: orders.status, deletedAt: orders.deletedAt }).from(orders).where(eq(orders.id, orderId)));
  if (!o0 || o0.deletedAt) throw new NotFoundError();
  if (o0.status === "draft") return deleteDraft(ctx, orderId);
  if (o0.status === "dispatched" || o0.status === "delivered") {
    throw new ConflictError("Pedido já expedido: use “Cancelar pedido” informando o que voltou ao estoque e depois exclua.");
  }
  if (o0.status === "closed") throw new ConflictError("Pedido encerrado não pode ser excluído.");
  if (o0.status === "confirmed") await cancelOrder(ctx, orderId, { reason: `Exclusão: ${reason}` });
  return withUser(ctx.user.id, async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!o || o.deletedAt) throw new NotFoundError();
    if (o.status !== "cancelled") throw new ConflictError("Somente pedidos cancelados podem ser excluídos.");
    const [chk] = await tx
      .select({
        due: orderDueSql(orders.id),
        received: orderReceivedSql(orders.id),
        consignmentPending: sql<number>`coalesce((select sum(c.delivered - c.consumed - c.returned_ok - c.returned_loss) from app.consignment_lines c where c.order_id = ${q(orders.id)}),0)::int`,
      })
      .from(orders)
      .where(eq(orders.id, orderId));
    if (chk.received !== 0) throw new ConflictError("O pedido tem recebimentos registrados. Estorne os recebimentos antes de excluir.");
    if (chk.due !== 0) throw new ConflictError("O pedido ainda tem valor a cobrar do cliente (itens que ficaram com ele). Não é possível excluir.");
    if (chk.consignmentPending > 0) throw new ConflictError("Há barris consignados pendentes de recolha neste pedido. Não é possível excluir.");
    await tx.update(orders).set({ deletedAt: new Date(), deletedBy: ctx.user.id, deleteReason: reason, updatedAt: new Date() }).where(eq(orders.id, orderId));
    await audit(tx, ctx, { action: "order.delete", entity: "orders", entityId: orderId, reason, data: { number: o.number, previousStatus: o0.status } });
  });
}

const cancelSchema = z.object({
  reason: zText(500).min(3, "Informe o motivo do cancelamento"),
  returns: z
    .array(z.object({ orderItemId: z.string().uuid(), returnedOk: z.number().int().min(0), lost: z.number().int().min(0) }))
    .default([]),
  idempotencyKey: z.string().optional().nullable(),
});

/**
 * Cancelamento auditado conforme o estado físico e financeiro:
 *  - confirmado: libera reservas e equipamentos, cancela cobrança e agenda;
 *  - expedido/entregue: registra devoluções informadas (entrada), mantém a saída do
 *    que não voltou, ajusta a cobrança ao que ficou com o cliente.
 * Recebimentos permanecem; o que exceder o devido fica "a regularizar/devolver".
 */
export async function cancelOrder(ctx: Ctx, orderId: string, input: unknown) {
  requirePerm(ctx, "orders.cancel");
  const d = parseInput(cancelSchema, input);
  return withUser(ctx.user.id, async (tx) => {
    const { result } = await once(tx, d.idempotencyKey, "order.cancel", ctx.user.id, async () => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      if (!o) throw new NotFoundError();
      if (o.status === "cancelled") return { already: true };
      if (o.status === "draft") throw new ConflictError("Rascunho deve ser excluído, não cancelado.");
      if (o.status === "closed") throw new ConflictError("Pedido encerrado não pode ser cancelado.");
      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
      const settings = await loadSettings(tx);
      const today = todayISO();
      const [mainCharge] = await tx.select().from(charges).where(and(eq(charges.orderId, orderId), eq(charges.kind, "order"), isNull(charges.cancelledAt))).for("update");

      if (o.status === "confirmed") {
        for (const it of items) {
          const open = await reservedForOrderItem(tx, it.id);
          if (open) await postMovement(tx, ctx.user.id, { variantId: it.variantId, kind: "unreserve", reservedDelta: -open, orderId, orderItemId: it.id, reason: `Cancelamento: ${d.reason}` });
        }
        const links = await tx.select().from(orderEquipment).where(and(eq(orderEquipment.orderId, orderId), eq(orderEquipment.status, "reserved")));
        for (const l of links) {
          if (l.reservationId) await releaseReservation(tx, ctx.user.id, l.reservationId, orderId);
          await tx.update(orderEquipment).set({ status: "cancelled" }).where(eq(orderEquipment.id, l.id));
        }
        if (mainCharge) await tx.update(charges).set({ cancelledAt: new Date(), cancelReason: d.reason }).where(eq(charges.id, mainCharge.id));
        await tx.update(agendaTasks).set({ status: "cancelled", updatedAt: new Date() }).where(and(eq(agendaTasks.orderId, orderId), inArray(agendaTasks.status, ["planned", "in_progress"])));
      } else {
        // Após expedição
        let keptSaleCents = 0;
        for (const it of items) {
          const ret = d.returns.find((r) => r.orderItemId === it.id) ?? { returnedOk: 0, lost: 0 };
          if (it.modality === "consignment") {
            const [line] = await tx.select().from(consignmentLines).where(eq(consignmentLines.orderItemId, it.id)).for("update");
            const pending = line ? line.delivered - line.consumed - line.returnedOk - line.returnedLoss : 0;
            if (ret.returnedOk + ret.lost > pending) throw new ValidationError(`Devolução acima do pendente para o item consignado (${pending}).`);
            if (line && ret.returnedOk) {
              await tx.update(consignmentLines).set({ returnedOk: line.returnedOk + ret.returnedOk, version: line.version + 1, updatedAt: new Date() }).where(eq(consignmentLines.id, line.id));
              await postMovement(tx, ctx.user.id, { variantId: it.variantId, kind: "consignment_return_ok", physicalDelta: ret.returnedOk, orderId, orderItemId: it.id, reason: `Cancelamento: ${d.reason}` });
              if (settings.containersEnabled) await tx.insert(containerMovements).values({ liters: it.liters, kind: "full_return", quantity: -ret.returnedOk, customerId: o.customerId, orderId, userId: ctx.user.id });
            }
            continue;
          }
          if (ret.returnedOk + ret.lost > it.quantity) throw new ValidationError("Devolução acima da quantidade expedida.");
          if (ret.returnedOk) {
            await postMovement(tx, ctx.user.id, { variantId: it.variantId, kind: "return_ok", physicalDelta: ret.returnedOk, orderId, orderItemId: it.id, reason: `Cancelamento: ${d.reason}` });
            const costBack = Math.round((it.costCents * ret.returnedOk) / it.quantity);
            await tx.insert(cogsEntries).values({ orderId, orderItemId: it.id, kind: "reversal", quantity: -ret.returnedOk, liters: -it.liters * ret.returnedOk, costCents: -costBack, recognizedOn: today });
            if (it.modality === "sale") {
              await tx.insert(revenueEntries).values({ orderId, orderItemId: it.id, kind: "reversal", amountCents: -it.barrelCents * ret.returnedOk, recognizedOn: today });
            }
            if (settings.containersEnabled) await tx.insert(containerMovements).values({ liters: it.liters, kind: "full_return", quantity: -ret.returnedOk, customerId: o.customerId, orderId, userId: ctx.user.id });
          }
          if (it.modality === "sale") keptSaleCents += it.barrelCents * (it.quantity - ret.returnedOk);
        }
        // Serviços, taxas e desconto deixam de ser devidos no cancelamento.
        const t = o.totals as OrderTotalsSummary;
        const extras = t.servicesTotalCents + t.deliveryFeeCents + t.additionsTotalCents - t.discountCents;
        if (extras) await tx.insert(revenueEntries).values({ orderId, kind: "reversal", amountCents: -extras, recognizedOn: today });
        if (mainCharge) {
          if (keptSaleCents === 0) await tx.update(charges).set({ cancelledAt: new Date(), cancelReason: d.reason }).where(eq(charges.id, mainCharge.id));
          else await adjustMainCharge(tx, ctx, orderId, keptSaleCents, o.paymentPlan as unknown[], `Cancelamento com mercadoria retida: ${d.reason}`);
        }
        await tx
          .update(agendaTasks)
          .set({ status: "cancelled", updatedAt: new Date() })
          .where(and(eq(agendaTasks.orderId, orderId), inArray(agendaTasks.status, ["planned", "in_progress"]), ne(agendaTasks.kind, "pickup"), ne(agendaTasks.kind, "equipment_pickup")));
      }
      await tx.update(orders).set({ status: "cancelled", cancelledAt: new Date(), cancelledBy: ctx.user.id, cancelReason: d.reason, version: o.version + 1, updatedAt: new Date() }).where(eq(orders.id, orderId));
      await audit(tx, ctx, { action: "order.cancel", entity: "orders", entityId: orderId, reason: d.reason, data: { fromStatus: o.status, returns: d.returns } });
      return { already: false };
    });
    return result;
  });
}

/** Recalcula preços de pedido confirmado com as tabelas vigentes (ação explícita e auditada). */
export async function recalculateOrder(ctx: Ctx, orderId: string, reason: string) {
  requirePerm(ctx, "pricing.recalculate");
  if (!reason?.trim()) throw new ValidationError("Informe o motivo do recálculo", { reason: "Obrigatório" });
  const detail = await getOrderInput(ctx, orderId);
  return withUser(ctx.user.id, async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!o || o.status !== "confirmed") throw new ConflictError("Somente pedidos confirmados e não expedidos podem ser recalculados.");
    const settings = await loadSettings(tx);
    const existing = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
    const d = parseInput(orderInputSchema, detail);
    d.additions = syncBoletoFeeAddition(d.additions, d.paymentPlan, (amountCents) => ({ label: BOLETO_FEE_LABEL, amountCents, serviceId: null }));
    const { built, totals, plan } = await buildOrder(tx, ctx, d, o.customerKind as CustomerKind, existing, settings, false);
    for (const b of built) {
      const prev = existing.find((e) => e.id === b.id)!;
      await tx
        .update(orderItems)
        .set({ priceBasis: b.priceBasis, pricePerLiterE4: b.pricePerLiterE4, barrelCents: b.barrelCents, priceOrigin: b.priceOrigin, priceRuleRef: b.priceRuleRef, costPerLiterE4: b.costPerLiterE4, lineCents: b.lineCents, costCents: b.costCents, snapshot: { ...(prev.snapshot as object), recalculatedAt: new Date().toISOString(), recalculatedBy: ctx.user.id, pricePerLiterE4: b.pricePerLiterE4, barrelCents: b.barrelCents, priceOrigin: b.priceOrigin, priceRuleRef: b.priceRuleRef } })
        .where(eq(orderItems.id, b.id!));
    }
    await tx.update(orders).set({ totals: totalsSummary(totals), dueTotalCents: totals.dueTotalCents, consignedPotentialCents: totals.consignedPotentialCents, version: o.version + 1, updatedAt: new Date() }).where(eq(orders.id, orderId));
    await adjustMainCharge(tx, ctx, orderId, totals.dueTotalCents, plan, `Recálculo: ${reason}`);
    await audit(tx, ctx, { action: "order.recalculate", entity: "orders", entityId: orderId, reason, data: { before: o.dueTotalCents, after: totals.dueTotalCents } });
  });
}

// ───────────────────────── Consultas ─────────────────────────

export interface OrderFilters {
  q?: string;
  from?: string;
  to?: string;
  customerKind?: string;
  status?: string;
  payment?: string;
  consignmentPending?: boolean;
  customerId?: string;
  page?: number;
  pageSize?: number;
}

export async function listOrders(ctx: Ctx, f: OrderFilters) {
  requireAny(ctx, ["orders.view", "orders.view_assigned"]);
  const { page, pageSize, offset } = pageParams(f.page, f.pageSize ?? 25);
  const showFinance = can(ctx, "orders.view");
  return withUser(ctx.user.id, async (tx) => {
    const due = orderDueSql(orders.id);
    const paid = orderPaidSql(orders.id);
    const conds = [isNull(orders.deletedAt)];
    if (!can(ctx, "orders.view")) conds.push(sql`app.order_is_assigned(${orders.id})`);
    if (f.from) conds.push(gte(orders.orderDate, f.from));
    if (f.to) conds.push(lte(orders.orderDate, f.to));
    if (f.customerKind) conds.push(eq(orders.customerKind, f.customerKind));
    if (f.customerId) conds.push(eq(orders.customerId, f.customerId));
    if (f.status === "open") conds.push(inArray(orders.status, ["confirmed", "dispatched", "delivered"]));
    else if (f.status === "valid") conds.push(inArray(orders.status, ["confirmed", "dispatched", "delivered", "closed"]));
    else if (f.status) conds.push(eq(orders.status, f.status));
    if (f.q) {
      const t = ilikeTerm(f.q);
      const num = Number(f.q.replace(/\D/g, ""));
      const dg = digits(f.q);
      conds.push(
        or(
          ilike(customers.name, t),
          ilike(orders.eventLocation, t),
          dg.length >= 4 ? ilike(customers.phone, `%${dg}%`) : undefined,
          dg.length >= 4 ? ilike(orders.onsiteContactPhone, `%${dg}%`) : undefined,
          Number.isSafeInteger(num) && num > 0 && num < 2_000_000_000 ? eq(orders.number, num) : undefined,
        )!,
      );
    }
    if (f.payment === "open") conds.push(sql`${paid} = 0 and ${due} > 0`);
    if (f.payment === "partial") conds.push(sql`${paid} > 0 and ${paid} < ${due}`);
    if (f.payment === "paid") conds.push(sql`${due} > 0 and ${paid} >= ${due}`);
    if (f.payment === "pending") conds.push(sql`${paid} < ${due}`);
    if (f.consignmentPending) {
      conds.push(sql`exists (select 1 from app.consignment_lines c where c.order_id = ${q(orders.id)} and c.delivered > c.consumed + c.returned_ok + c.returned_loss)`);
    }
    const where = conds.length ? and(...conds) : undefined;
    const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(orders).innerJoin(customers, eq(customers.id, orders.customerId)).where(where);
    const [sums] = await tx
      .select({ due: sql<number>`coalesce(sum(${orders.dueTotalCents}),0)::int`, potential: sql<number>`coalesce(sum(${orders.consignedPotentialCents}),0)::int` })
      .from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(and(where, inArray(orders.status, ["confirmed", "dispatched", "delivered", "closed"])));
    const rows = await tx
      .select({
        id: orders.id,
        number: orders.number,
        status: orders.status,
        orderDate: orders.orderDate,
        eventDate: orders.eventDate,
        eventLocation: orders.eventLocation,
        deliveryDate: orders.deliveryDate,
        customerKind: orders.customerKind,
        customerName: customers.name,
        customerPhone: customers.phone,
        dueTotalCents: orders.dueTotalCents,
        consignedPotentialCents: orders.consignedPotentialCents,
        chargedCents: due,
        paidCents: paid,
        consignmentPending: sql<number>`coalesce((select sum(c.delivered - c.consumed - c.returned_ok - c.returned_loss) from app.consignment_lines c where c.order_id = ${q(orders.id)}),0)::int`,
        driverName: users.name,
      })
      .from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(users, eq(users.id, orders.driverId))
      .where(where)
      .orderBy(desc(orders.orderDate), desc(orders.number))
      .limit(pageSize)
      .offset(offset);
    return {
      rows: rows.map((r) => (showFinance ? r : { ...r, dueTotalCents: null, consignedPotentialCents: null, chargedCents: null, paidCents: null })),
      total,
      page,
      pageSize,
      sums: showFinance ? sums : null,
    };
  });
}

/** Pedido completo para a tela de detalhe, com corte por permissão. */
export async function getOrder(ctx: Ctx, orderId: string) {
  requireAny(ctx, ["orders.view", "orders.view_assigned"]);
  return withUser(ctx.user.id, async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
    if (!o) throw new NotFoundError("Pedido não encontrado ou fora do seu escopo");
    const [cust] = await tx.select().from(customers).where(eq(customers.id, o.customerId));
    const items = await tx
      .select({ i: orderItems, brand: products.brand, productName: products.name, beerType: products.beerType })
      .from(orderItems)
      .innerJoin(products, eq(products.id, orderItems.productId))
      .where(eq(orderItems.orderId, orderId))
      .orderBy(asc(orderItems.position));
    const services = await tx
      .select({ s: orderServices, serviceName: technicalServices.name, category: technicalServices.category, responsibleName: users.name })
      .from(orderServices)
      .innerJoin(technicalServices, eq(technicalServices.id, orderServices.serviceId))
      .leftJoin(users, eq(users.id, orderServices.responsibleId))
      .where(eq(orderServices.orderId, orderId));
    const eqs = await tx
      .select({ l: orderEquipment, code: equipment.code, name: equipment.name, category: equipment.category, taps: equipment.taps, internalValueCents: equipment.internalValueCents, equipmentStatus: equipment.status })
      .from(orderEquipment)
      .innerJoin(equipment, eq(equipment.id, orderEquipment.equipmentId))
      .where(eq(orderEquipment.orderId, orderId));
    const lines = await tx.select().from(consignmentLines).where(eq(consignmentLines.orderId, orderId));
    const tasks = await tx
      .select({ t: agendaTasks, assignedName: users.name })
      .from(agendaTasks)
      .leftJoin(users, eq(users.id, agendaTasks.assignedTo))
      .where(eq(agendaTasks.orderId, orderId))
      .orderBy(asc(agendaTasks.scheduledDate));
    const [driver] = o.driverId ? await tx.select({ name: users.name }).from(users).where(eq(users.id, o.driverId)) : [];
    const showCosts = can(ctx, "orders.view_costs");
    const fullView = can(ctx, "orders.view");
    const finance = fullView ? await orderFinance(tx, orderId) : null;
    const closure = fullView ? await closureCheck(tx, orderId) : null;
    const totals = o.totals as OrderTotalsSummary | null;
    return {
      order: {
        ...o,
        internalNotes: fullView ? o.internalNotes : "",
        totals: totals && !showCosts ? { ...totals, saleCostCents: null, consignedCostCents: null, bonusCostCents: null, saleMarginBps: null, saleMarkupBps: null, saleProfitCents: null } : totals,
      },
      // Pedidos confirmados mostram o cliente como estava na confirmação.
      customer: cust
        ? (() => {
            const snap = o.customerSnapshot;
            const src = snap ?? { name: cust.name, legalName: cust.legalName, document: cust.document, phone: cust.phone, email: cust.email, address: cust.address };
            return { id: cust.id, name: src.name, legalName: src.legalName, kind: cust.kind, phone: src.phone, document: fullView ? src.document : "", email: fullView ? src.email : "", address: src.address, fromSnapshot: !!snap };
          })()
        : null,
      driverName: driver?.name ?? null,
      items: items.map(({ i, ...p }) => ({
        ...i,
        ...p,
        costPerLiterE4: showCosts ? i.costPerLiterE4 : null,
        costCents: showCosts ? i.costCents : null,
        snapshot: showCosts ? i.snapshot : null,
        pricePerLiterE4: fullView ? i.pricePerLiterE4 : null,
        barrelCents: fullView ? i.barrelCents : null,
        lineCents: fullView ? i.lineCents : null,
      })),
      services: services.map(({ s, ...r }) => ({ ...s, ...r, unitCents: fullView ? s.unitCents : null })),
      equipment: eqs.map(({ l, ...e }) => ({ ...l, ...e, internalValueCents: showCosts ? e.internalValueCents : null })),
      consignment: lines.map((l) => ({ ...l, costPerLiterE4: showCosts ? l.costPerLiterE4 : null, unitCents: fullView ? l.unitCents : null })),
      tasks: tasks.map((t) => ({ ...t.t, assignedName: t.assignedName })),
      finance,
      closure,
    };
  });
}

/** Converte o pedido gravado no formato de entrada do formulário. */
export async function getOrderInput(ctx: Ctx, orderId: string): Promise<OrderInput & { id: string; number: number; status: string; version: number }> {
  requirePerm(ctx, "orders.view");
  return withUser(ctx.user.id, async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
    if (!o) throw new NotFoundError();
    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.position));
    const svcs = await tx.select().from(orderServices).where(eq(orderServices.orderId, orderId));
    const eqs = await tx.select().from(orderEquipment).where(and(eq(orderEquipment.orderId, orderId), ne(orderEquipment.status, "cancelled")));
    return {
      id: o.id,
      number: o.number,
      status: o.status,
      version: o.version,
      expectedVersion: o.version,
      customerId: o.customerId,
      orderDate: o.orderDate,
      eventDate: o.eventDate,
      eventStart: o.eventStart,
      eventEnd: o.eventEnd,
      eventLocation: o.eventLocation,
      deliveryAddress: o.deliveryAddress,
      deliveryDate: o.deliveryDate,
      deliveryWindowStart: o.deliveryWindowStart,
      deliveryWindowEnd: o.deliveryWindowEnd,
      pickupDate: o.pickupDate,
      pickupTime: o.pickupTime,
      onsiteContactName: o.onsiteContactName,
      onsiteContactPhone: o.onsiteContactPhone,
      driverId: o.driverId,
      deliveryNotes: o.deliveryNotes,
      internalNotes: o.internalNotes,
      deliveryFeeCents: o.deliveryFeeCents,
      additions: o.additions,
      discount: o.discountType ? { type: o.discountType as "amount" | "percent", value: o.discountValue, base: o.discountBase as "products" } : null,
      items: items.map((i) => ({
        id: i.id,
        variantId: i.variantId,
        modality: i.modality as Modality,
        quantity: i.quantity,
        manual: i.priceOrigin === "manual" ? { basis: i.priceBasis as PriceBasis, value: i.priceBasis === "liter" ? i.pricePerLiterE4 : i.barrelCents } : null,
        manualReason: i.manualReason,
        belowMarginReason: i.belowMarginReason,
      })),
      services: svcs.map((s) => ({ id: s.id, serviceId: s.serviceId, description: s.description, quantity: s.quantity, unitCents: s.unitCents, charged: s.charged, responsibleId: s.responsibleId, scheduledDate: s.scheduledDate, equipmentId: s.equipmentId })),
      equipment: eqs.map((e) => ({ id: e.id, equipmentId: e.equipmentId, mode: e.mode as "temporary" | "fixed", location: e.location, responsibleId: e.responsibleId })),
      paymentPlan: (o.paymentPlan as OrderInput["paymentPlan"]) ?? [],
    };
  });
}

/** Simulação de disponibilidade para rascunho (sem efeitos). */
export async function simulateAvailability(ctx: Ctx, lines: { variantId: string; quantity: number }[]) {
  requireAny(ctx, ["orders.create", "orders.edit", "stock.view"]);
  return withUser(ctx.user.id, async (tx) => {
    const ids = [...new Set(lines.map((l) => l.variantId))];
    if (!ids.length) return [];
    const bal = await balancesTx(tx, ids);
    return bal.map((b) => {
      const want = lines.filter((l) => l.variantId === b.variantId).reduce((a, l) => a + l.quantity, 0);
      return { variantId: b.variantId, available: b.available, requested: want, after: b.available - want, shortage: Math.max(0, want - Math.max(0, b.available)) };
    });
  });
}

/** Dados de apoio ao formulário (variantes ativas com preços padrão). */
export async function orderFormOptions(ctx: Ctx) {
  requireAny(ctx, ["orders.create", "orders.edit"]);
  return withUser(ctx.user.id, async (tx) => {
    const variants = await tx
      .select({ id: productVariants.id, productId: products.id, brand: products.brand, name: products.name, beerType: products.beerType, liters: productVariants.liters, costPerLiterE4: productVariants.costPerLiterE4, priceFixedE4: productVariants.priceFixedE4, priceEventE4: productVariants.priceEventE4 })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(and(eq(productVariants.status, "active"), eq(products.status, "active")))
      .orderBy(asc(products.brand), asc(products.name), asc(productVariants.liters));
    const services = await tx.select().from(technicalServices).where(eq(technicalServices.status, "active")).orderBy(asc(technicalServices.name));
    const equip = await tx
      .select({ id: equipment.id, code: equipment.code, name: equipment.name, category: equipment.category, status: equipment.status, taps: equipment.taps })
      .from(equipment)
      .where(ne(equipment.status, "written_off"))
      .orderBy(asc(equipment.code));
    const people = await tx.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.status, "active"), ne(users.id, PONTE_USER_ID))).orderBy(asc(users.name));
    const settings = await loadSettings(tx);
    return {
      variants: variants.map((v) => (can(ctx, "orders.view_costs") ? v : { ...v, costPerLiterE4: null })),
      services,
      equipment: equip,
      people,
      creditPolicy: settings.creditPolicy,
      minMarginBps: settings.minMarginBps,
      pixKey: settings.pixKey,
      boletoDefaultDays: settings.boletoDefaultDays,
    };
  });
}


