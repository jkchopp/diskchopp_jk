import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { todayISO, zonedToInstant } from "@/domain/dates";
import { perLiterE4FromBarrel } from "@/domain/money";
import {
  buildCustomerIndex,
  matchCustomer,
  matchProduct,
  normName,
  parseBase44Workbook,
  productKey,
  ORDER_IMPORT_MAX,
  STATUS_LABEL,
  type B44Item,
  type B44Method,
  type B44Order,
  type CustomerMatch,
} from "@/domain/order-import";
import { computeOrderTotals, TotalsError, type OrderTotals } from "@/domain/order-totals";
import { audit } from "../audit";
import { requirePerm, type Ctx } from "../context";
import { withUser } from "../db/client";
import {
  cashMovements,
  charges,
  cogsEntries,
  consignmentLines,
  customers,
  financialAccounts,
  orderItems,
  orderServices,
  orders,
  paymentAllocations,
  payments,
  productVariants,
  products,
  revenueEntries,
  technicalServices,
  variantPriceHistory,
  type Address,
} from "../db/schema";
import { ValidationError } from "../errors";
import { parseInput } from "./common";
import { syncTasks, totalsSummary } from "./orders";

const sheetSchema = z.object({
  name: z.string().max(120),
  rows: z.array(z.array(z.string().max(4000)).max(120)).max(ORDER_IMPORT_MAX * 6),
});

const importSchema = z.object({
  dryRun: z.boolean(),
  sheets: z.array(sheetSchema).min(1, "Envie a planilha").max(12),
  /** Escolha manual do cliente por nome da planilha: id do cadastro ou "new". */
  customerChoices: z.record(z.string().max(300), z.string().max(40)).default({}),
});

const STANDARD_LITERS = [10, 15, 20, 30, 50];

export interface OrderImportRow {
  line: number;
  code: string;
  date: string;
  client: string;
  customer: string;
  status: string;
  dueCents: number;
  paidCents: number;
  result: "create" | "exists" | "error";
  message: string;
}

export interface OrderImportCustomer {
  client: string;
  orders: number;
  how: CustomerMatch["how"] | "chosen" | "new";
  /** Cadastro escolhido (null = criar novo). */
  customerId: string | null;
  candidates: { id: string; label: string }[];
}

export interface OrderImportResult {
  dryRun: boolean;
  created: number;
  existing: number;
  errors: number;
  totals: { orders: number; cancelled: number; dueCents: number; paidCents: number; pendingCents: number; payments: number };
  matchedCustomers: number;
  customers: OrderImportCustomer[];
  customerOptions: { id: string; label: string }[];
  newCustomers: string[];
  newProducts: string[];
  newServices: string[];
  loose: string[];
  warnings: string[];
  rows: OrderImportRow[];
}

type CustomerRow = { id: string; name: string; legalName: string; phone: string; kind: string; document: string; email: string; address: unknown; createdAt: Date };

const customerLabel = (c: CustomerRow) => {
  const city = (c.address as Address | null)?.city;
  const extra = [c.legalName && normName(c.legalName) !== normName(c.name) ? c.legalName : "", city, c.phone].filter(Boolean).join(" · ");
  return extra ? `${c.name} — ${extra}` : c.name;
};

interface PlannedPayment {
  amountCents: number;
  date: string;
  method: B44Method;
  notes: string;
}

interface PlannedItem {
  item: B44Item;
  productRef: string;
  liters: number;
  modality: "sale" | "consignment" | "bonus";
}

interface PlannedOrder {
  o: B44Order;
  clientKey: string;
  items: PlannedItem[];
  services: { key: string; description: string; quantity: number; unitCents: number }[];
  deliveryFeeCents: number;
  additions: { label: string; amountCents: number }[];
  discountCents: number;
  totals: OrderTotals;
  payments: PlannedPayment[];
  notes: string[];
}

/**
 * Importa pedidos exportados do Base44. Cada pedido entra com o status de origem,
 * cobrança e pagamentos já registrados; o estoque não é movimentado. O código de
 * origem fica em `external_ref` e torna a importação repetível sem duplicar.
 */
function deliveryAddressFor(o: B44Order, fallback: Address | null): Address {
  const a = o.deliveryAddress;
  if (!a) return (fallback ?? {}) as Address;
  const base = (fallback ?? {}) as Address;
  // Mesma cidade sem CEP na planilha: aproveita o CEP só se a rua também for a do cadastro.
  const sameStreet = base.street && a.street && base.street.trim().toLowerCase() === a.street.trim().toLowerCase();
  return { street: a.street, number: a.number, complement: a.complement, district: a.district, city: a.city || (base.city ?? ""), state: a.state || (base.state ?? ""), zip: a.zip || (sameStreet ? (base.zip ?? "") : ""), lat: null, lng: null } as Address;
}

function eventLocationText(a: Address): string {
  const first = [a.street?.trim(), a.number?.trim()].filter(Boolean).join(", ");
  const cityUf = [a.city?.trim(), a.state?.trim()].filter(Boolean).join("/");
  return [first, a.district?.trim(), cityUf].filter(Boolean).join(" · ");
}

export async function importOrders(ctx: Ctx, input: unknown): Promise<OrderImportResult> {
  requirePerm(ctx, "orders.create");
  requirePerm(ctx, "finance.payment_register");
  const d = parseInput(importSchema, input);
  const wb = parseBase44Workbook(d.sheets);
  if (wb.orders.length > ORDER_IMPORT_MAX) throw new ValidationError(`A planilha tem ${wb.orders.length} pedidos. Envie no máximo ${ORDER_IMPORT_MAX} por vez.`);
  const global = wb.errors.filter((e) => e.line === 0);
  if (global.length) throw new ValidationError(global.map((e) => e.message).join(" "));
  if (wb.orders.length === 0) throw new ValidationError("Nenhum pedido encontrado na aba \"Pedidos\".");

  return withUser(ctx.user.id, async (tx) => {
    const warnings: string[] = [];
    const rows: OrderImportRow[] = [];

    // ── Clientes ──
    const custRows: CustomerRow[] = await tx
      .select({ id: customers.id, name: customers.name, legalName: customers.legalName, phone: customers.phone, kind: customers.kind, document: customers.document, email: customers.email, address: customers.address, createdAt: customers.createdAt })
      .from(customers)
      .where(isNull(customers.mergedIntoId))
      .orderBy(customers.createdAt);
    const custById = new Map(custRows.map((c) => [c.id, c]));
    const index = buildCustomerIndex(custRows);
    const clientOrders = new Map<string, B44Order[]>();
    for (const o of wb.orders) {
      const k = o.client.trim();
      if (!clientOrders.has(k)) clientOrders.set(k, []);
      clientOrders.get(k)!.push(o);
    }
    const clientResolved = new Map<string, string | null>(); // null = criar novo
    const attention: OrderImportCustomer[] = [];
    let matchedCustomers = 0;
    for (const [client, list] of clientOrders) {
      const m = matchCustomer(client, index);
      const choice = d.customerChoices[client];
      let id: string | null;
      let how: OrderImportCustomer["how"] = m.how;
      if (choice === "new") {
        id = null;
        how = "new";
      } else if (choice && custById.has(choice)) {
        id = choice;
        how = "chosen";
      } else if (m.id) {
        id = m.id;
      } else if (m.how === "ambiguous") {
        id = m.candidates[0];
      } else {
        id = null;
      }
      clientResolved.set(client, id);
      if (how === "exact") {
        matchedCustomers++;
        continue;
      }
      const candIds = [...new Set([...(id ? [id] : []), ...m.candidates])];
      attention.push({ client, orders: list.length, how, customerId: id, candidates: candIds.map((cid) => ({ id: cid, label: customerLabel(custById.get(cid)!) })) });
    }
    attention.sort((a, b) => rank(a.how) - rank(b.how) || a.client.localeCompare(b.client, "pt-BR"));
    const newCustomers = [...clientResolved].filter(([, id]) => id === null).map(([c]) => c);

    // ── Produtos e serviços ──
    const prodRows = await tx.select().from(products);
    const varRows = await tx.select().from(productVariants);
    const newProducts = new Map<string, { name: string; brand: string; beerType: string; liters: Set<number> }>();
    const newVariants = new Map<string, { productId: string; liters: number }>();
    const productLabel = new Map<string, string>(prodRows.map((p) => [p.id, p.name]));
    const resolveProduct = (it: B44Item): string => {
      const p = matchProduct(it, prodRows);
      if (p) {
        if (!varRows.some((v) => v.productId === p.id && v.liters === it.liters)) newVariants.set(`${p.id}:${it.liters}`, { productId: p.id, liters: it.liters });
        return p.id;
      }
      const key = `new:${productKey(it.product)}`;
      if (!newProducts.has(key)) {
        newProducts.set(key, { name: it.product.trim().toUpperCase(), brand: (it.brand || it.product).trim().toUpperCase(), beerType: it.style.trim() || "Pilsen", liters: new Set(STANDARD_LITERS) });
        productLabel.set(key, it.product.trim().toUpperCase());
      }
      newProducts.get(key)!.liters.add(it.liters);
      return key;
    };
    const svcRows = await tx.select().from(technicalServices);
    const newServices = new Map<string, { name: string; priceCents: number }>();
    const resolveService = (description: string, unitCents: number) => {
      const n = normName(description);
      const s = svcRows.find((r) => normName(r.name) === n);
      if (s) return s.id;
      const key = `new:${n}`;
      if (!newServices.has(key)) newServices.set(key, { name: description.trim(), priceCents: unitCents });
      return key;
    };
    const costOf = (productRef: string, liters: number) => varRows.find((v) => v.productId === productRef && v.liters === liters)?.costPerLiterE4 ?? 0;

    // ── Pedidos já existentes ──
    const codes = wb.orders.map((o) => o.code);
    const existingRefs = new Set(
      (await tx.select({ ref: orders.externalRef }).from(orders).where(and(isNotNull(orders.externalRef), inArray(orders.externalRef, codes)))).map((r) => r.ref!),
    );
    const nums = wb.orders.map((o) => o.number).filter((n): n is number => n !== null);
    const takenNumbers = new Set(nums.length ? (await tx.select({ n: orders.number }).from(orders).where(inArray(orders.number, nums))).map((r) => r.n) : []);

    const itemsByCode = group(wb.items, (i) => i.code);
    const svcByCode = group(wb.services, (s) => s.code);
    const payByCode = group(wb.payments, (p) => p.code);
    const errorsByCode = group(wb.errors, (e) => e.code);
    for (const code of itemsByCode.keys()) if (!codes.includes(code)) warnings.push(`Itens do pedido ${code} sem pedido correspondente na aba "Pedidos".`);
    for (const code of payByCode.keys()) if (!codes.includes(code)) warnings.push(`Pagamentos do pedido ${code} sem pedido correspondente na aba "Pedidos".`);
    for (const e of wb.errors.filter((x) => !codes.includes(x.code) && x.line > 0)) {
      rows.push({ line: e.line, code: e.code, date: "", client: "", customer: "", status: e.sheet, dueCents: 0, paidCents: 0, result: "error", message: `Aba ${e.sheet}, linha ${e.line}: ${e.message}` });
    }

    const loose = new Set<string>();
    const planned: PlannedOrder[] = [];
    let cancelled = 0;
    let dueSum = 0;
    let paidSum = 0;
    let payCount = 0;
    for (const o of wb.orders) {
      const client = o.client.trim();
      const cid = clientResolved.get(client) ?? null;
      const label = cid ? custById.get(cid)!.name : `${client} (novo cadastro)`;
      const base = { line: o.line, code: o.code, date: o.orderDate, client, customer: label, status: STATUS_LABEL[o.status], dueCents: o.status === "cancelled" ? 0 : o.dueCents, paidCents: o.paidCents };
      if (existingRefs.has(o.code)) {
        rows.push({ ...base, result: "exists", message: "Já importado antes" });
        continue;
      }
      const itemErrors = errorsByCode.get(o.code)?.filter((e) => e.sheet !== "Pedidos") ?? [];
      if (itemErrors.length) {
        rows.push({ ...base, result: "error", message: itemErrors.map((e) => `Aba ${e.sheet}, linha ${e.line}: ${e.message}`).join("; ") });
        continue;
      }
      const notes: string[] = [];
      const its = itemsByCode.get(o.code) ?? [];
      const plannedItems: PlannedItem[] = [];
      const additions: { label: string; amountCents: number }[] = [];
      let deliveryFeeCents = 0;
      let discountCents = 0;
      for (const it of its) {
        if (it.loose) {
          loose.add(it.product.trim());
          const sale = it.modality !== "bonus";
          additions.push({ label: `${it.product.trim()} (${it.quantity} un.${sale ? "" : ", bonificação"})`.slice(0, 120), amountCents: sale ? it.unitCents * it.quantity : 0 });
        } else {
          const modality = it.consumed ? "sale" : it.modality;
          if (it.consumed) notes.push(`${it.product} ${it.liters} L: consignado consumido no Base44, lançado como venda.`);
          plannedItems.push({ item: it, productRef: resolveProduct(it), liters: it.liters, modality });
        }
        if (it.additionCents > 0) {
          if (/entrega|frete/i.test(it.notes) || !it.notes) deliveryFeeCents += it.additionCents;
          else additions.push({ label: `${it.notes} (${it.product.trim()})`.slice(0, 120), amountCents: it.additionCents });
        }
        discountCents += it.discountCents;
      }
      const services = (svcByCode.get(o.code) ?? []).map((s) => ({ key: resolveService(s.description, s.unitCents), description: s.description.trim(), quantity: s.quantity, unitCents: s.unitCents }));
      if (plannedItems.length === 0 && services.length === 0 && additions.length === 0) {
        rows.push({ ...base, result: "error", message: "Pedido sem itens na aba \"Itens\"" });
        continue;
      }
      let totals: OrderTotals;
      try {
        totals = computeOrderTotals({
          items: plannedItems.map((p, i) => ({ key: String(i), modality: p.modality, quantity: p.item.quantity, liters: p.liters, barrelCents: p.item.unitCents, costPerLiterE4: costOf(p.productRef, p.liters) })),
          services: services.map((s, i) => ({ key: String(i), serviceId: s.key, charged: true, quantity: s.quantity, unitCents: s.unitCents })),
          deliveryFeeCents,
          additions,
          discount: discountCents > 0 ? { type: "amount", value: discountCents, base: "total" } : null,
        });
      } catch (e) {
        if (e instanceof TotalsError) {
          rows.push({ ...base, result: "error", message: e.message });
          continue;
        }
        throw e;
      }
      if (o.status !== "cancelled" && totals.dueTotalCents !== o.dueCents) {
        notes.push(`Soma dos itens (R$ ${(totals.dueTotalCents / 100).toFixed(2)}) difere do valor líquido do Base44; cobrança pelo valor do Base44.`);
      }

      // Pagamentos: lançamentos individuais quando batem com o "Já pago"; senão, um lançamento consolidado.
      const pays = payByCode.get(o.code) ?? [];
      const sumPay = pays.filter((p) => !p.reversal).reduce((a, p) => a + p.amountCents, 0);
      const hasReversal = pays.some((p) => p.reversal);
      let plannedPays: PlannedPayment[] = [];
      const fallbackMethod: B44Method = o.method ?? "transfer";
      if (o.status === "cancelled") {
        if (pays.length) notes.push("Pedido cancelado: pagamentos da planilha não importados.");
      } else if (pays.length && !hasReversal && sumPay === o.paidCents) {
        plannedPays = pays.map((p) => ({ amountCents: p.amountCents, date: p.date, method: p.method ?? fallbackMethod, notes: p.notes }));
      } else if (o.paidCents > 0) {
        const last = [...pays].reverse().find((p) => !p.reversal);
        plannedPays = [
          {
            amountCents: o.paidCents,
            date: last?.date ?? o.deliveryDate ?? o.orderDate,
            method: last?.method ?? fallbackMethod,
            notes: pays.length ? `Valor consolidado do Base44 (${pays.filter((p) => !p.reversal).length} pagamento(s) e ${pays.filter((p) => p.reversal).length} estorno(s))` : "Pagamento informado no Base44",
          },
        ];
        if (pays.length) notes.push("Pagamentos com estornos no Base44: importado o valor líquido pago em um só lançamento.");
      }
      if (o.status === "cancelled") cancelled++;
      else {
        dueSum += o.dueCents;
        paidSum += o.paidCents;
      }
      payCount += plannedPays.length;
      planned.push({ o, clientKey: client, items: plannedItems, services, deliveryFeeCents, additions, discountCents, totals, payments: plannedPays, notes });
      const flags: string[] = [];
      if (o.number && takenNumbers.has(o.number)) flags.push(`número ${o.number} já usado no Disk Chopp: receberá um número novo`);
      flags.push(...notes);
      rows.push({ ...base, result: "create", message: flags.join(" ") });
    }

    const accounts = await tx.select().from(financialAccounts).where(eq(financialAccounts.active, true)).orderBy(financialAccounts.createdAt);
    if (payCount > 0 && accounts.length === 0) throw new ValidationError("Cadastre uma conta financeira ativa (Financeiro) antes de importar pagamentos.");

    const result: OrderImportResult = {
      dryRun: d.dryRun,
      created: 0,
      existing: rows.filter((r) => r.result === "exists").length,
      errors: rows.filter((r) => r.result === "error").length,
      totals: { orders: planned.length, cancelled, dueCents: dueSum, paidCents: paidSum, pendingCents: Math.max(0, dueSum - paidSum), payments: payCount },
      matchedCustomers,
      customers: attention,
      customerOptions: attention.length ? custRows.map((c) => ({ id: c.id, label: customerLabel(c) })).sort((a, b) => a.label.localeCompare(b.label, "pt-BR")) : [],
      newCustomers,
      newProducts: [...newProducts.values()].map((p) => p.name),
      newServices: [...newServices.values()].map((s) => s.name),
      loose: [...loose],
      warnings,
      rows,
    };
    if (d.dryRun || planned.length === 0) return result;

    // ───────────── Gravação ─────────────
    const usedClients = new Set(planned.map((p) => p.clientKey));
    const toCreateCustomers = newCustomers.filter((c) => usedClients.has(c));
    if (toCreateCustomers.length) requirePerm(ctx, "customers.edit");
    if (newProducts.size || newVariants.size) requirePerm(ctx, "products.edit");
    if (newServices.size) requirePerm(ctx, "services.edit");

    const customerIds = new Map<string, string>();
    for (const client of toCreateCustomers) {
      const kindLabel = normName(clientOrders.get(client)![0].clientType);
      const kind = kindLabel.includes("fixo") ? "fixed" : "event";
      const [c] = await tx
        .insert(customers)
        .values({ kind, name: client, notes: "Cadastro criado na importação de pedidos do Base44.", commercialStatus: "active", funnelStage: kind === "event" ? "new" : null, partnershipStage: kind === "fixed" ? "active" : null, createdBy: ctx.user.id })
        .returning();
      customerIds.set(client, c.id);
      custById.set(c.id, { id: c.id, name: c.name, legalName: c.legalName, phone: c.phone, kind: c.kind, document: c.document, email: c.email, address: c.address, createdAt: c.createdAt });
    }
    for (const [client, id] of clientResolved) if (id) customerIds.set(client, id);

    // Produtos que só existem no histórico do Base44 entram INATIVOS: guardam os pedidos antigos sem
    // aparecer na escolha de produto nem no catálogo (o catálogo é o cadastrado no DISK CHOPP).
    const productIds = new Map<string, string>();
    for (const [key, p] of newProducts) {
      const [row] = await tx.insert(products).values({ beerType: p.beerType, brand: p.brand, name: p.name, status: "inactive" }).returning({ id: products.id });
      productIds.set(key, row.id);
      for (const liters of [...p.liters].sort((a, b) => a - b)) newVariants.set(`${row.id}:${liters}`, { productId: row.id, liters });
    }
    for (const v of newVariants.values()) {
      const [nv] = await tx.insert(productVariants).values({ productId: v.productId, liters: v.liters, costPerLiterE4: 0, priceFixedE4: null, priceEventE4: null, status: "inactive" }).returning();
      varRows.push(nv);
      await tx.insert(variantPriceHistory).values({ variantId: nv.id, version: 1, costPerLiterE4: 0, priceFixedE4: null, priceEventE4: null, changedBy: ctx.user.id, reason: "Importação Base44" });
    }
    const serviceIds = new Map<string, string>();
    for (const [key, s] of newServices) {
      const [row] = await tx.insert(technicalServices).values({ name: s.name, priceCents: s.priceCents, category: "other" }).returning({ id: technicalServices.id });
      serviceIds.set(key, row.id);
    }
    const accountFor = (method: string) => (accounts.find((a) => a.isDefaultFor.includes(method)) ?? accounts[0]).id;
    const today = todayISO();
    const createdIds: string[] = [];

    for (const p of planned) {
      const { o, totals } = p;
      const customerId = customerIds.get(p.clientKey)!;
      const cust = custById.get(customerId)!;
      const status = o.status === "cancelled" ? "cancelled" : o.status === "confirmed" ? "confirmed" : o.status === "picked_up" && o.paidCents >= o.dueCents ? "closed" : "delivered";
      const delivered = status === "delivered" || status === "closed";
      const confirmedAt = zonedToInstant(o.createdDate ?? o.orderDate, "12:00");
      const deliveredAt = delivered ? zonedToInstant(o.deliveryDate ?? o.orderDate, o.deliveryTime ?? "12:00") : null;
      const boletoDue = o.boleto?.dueDate ?? null;
      const plan = o.method
        ? [
            {
              method: o.method,
              amountCents: o.dueCents,
              installments: 1,
              boleto:
                o.method === "boleto" && o.boleto
                  ? { issueDate: o.boleto.issueDate ?? o.orderDate, days: o.boleto.days ?? 0, idCode: o.boleto.code, code: "", dueDateOverride: null, overrideReason: null, dueDate: boletoDue ?? o.deliveryDate ?? o.orderDate }
                  : null,
            },
          ]
        : [];
      const notes = [
        o.notes,
        `Importado do Base44 (${o.code}). Status no Base44: ${o.statusLabel}.`,
        !o.method && o.methodLabel ? `Forma de pagamento no Base44: ${o.methodLabel}.` : "",
        o.status === "picked_up" ? "Barris recolhidos no Base44." : "",
        ...p.notes,
      ]
        .filter(Boolean)
        .join("\n")
        .slice(0, 2000);
      const number = o.number && !takenNumbers.has(o.number) ? o.number : undefined;
      if (number) takenNumbers.add(number);
      const [row] = await tx
        .insert(orders)
        .values({
          ...(number ? { number } : {}),
          customerId,
          customerKind: cust.kind,
          orderDate: o.orderDate,
          deliveryDate: o.deliveryDate,
          deliveryWindowStart: o.deliveryTime,
          // Endereço de entrega da planilha; sem ele, o do cadastro do cliente.
          deliveryAddress: deliveryAddressFor(o, cust.address as Address | null),
          eventLocation: eventLocationText(deliveryAddressFor(o, cust.address as Address | null)),
          pickupDate: o.pickupDate,
          pickupTime: o.pickupTime,
          internalNotes: notes,
          deliveryFeeCents: p.deliveryFeeCents,
          additions: p.additions,
          discountType: p.discountCents > 0 ? "amount" : null,
          discountValue: p.discountCents,
          discountBase: "total",
          status,
          totals: totalsSummary(totals),
          dueTotalCents: o.status === "cancelled" ? totals.dueTotalCents : o.dueCents,
          consignedPotentialCents: totals.consignedPotentialCents,
          paymentPlan: plan,
          customerSnapshot: { name: cust.name, legalName: cust.legalName, document: cust.document, phone: cust.phone, email: cust.email, address: (cust.address ?? {}) as Record<string, unknown>, capturedAt: new Date().toISOString() },
          confirmedAt,
          confirmedBy: ctx.user.id,
          dispatchedAt: deliveredAt,
          deliveredAt,
          closedAt: status === "closed" ? new Date() : null,
          cancelledAt: status === "cancelled" ? confirmedAt : null,
          cancelledBy: status === "cancelled" ? ctx.user.id : null,
          cancelReason: status === "cancelled" ? "Cancelado no Base44" : null,
          externalRef: o.code,
          createdBy: ctx.user.id,
        })
        .returning({ id: orders.id, number: orders.number });
      createdIds.push(row.id);

      // Itens
      const recognizedOn = o.deliveryDate ?? o.orderDate;
      for (let i = 0; i < p.items.length; i++) {
        const it = p.items[i];
        const productId = productIds.get(it.productRef) ?? it.productRef;
        const variant = varRows.find((v) => v.productId === productId && v.liters === it.liters)!;
        const t = totals.items[i];
        const [prod] = prodRows.filter((x) => x.id === productId);
        const [ir] = await tx
          .insert(orderItems)
          .values({
            orderId: row.id,
            position: i,
            productId,
            variantId: variant.id,
            liters: it.liters,
            modality: it.modality,
            quantity: it.item.quantity,
            priceBasis: "barrel",
            pricePerLiterE4: perLiterE4FromBarrel(it.item.unitCents, it.liters),
            barrelCents: it.item.unitCents,
            priceOrigin: "import",
            priceRuleRef: "base44",
            costPerLiterE4: variant.costPerLiterE4,
            lineCents: t.lineCents,
            costCents: t.costCents,
            snapshot: {
              brand: prod?.brand ?? it.item.brand,
              productName: prod?.name ?? productLabel.get(it.productRef) ?? it.item.product,
              beerType: prod?.beerType ?? it.item.style,
              liters: it.liters,
              modality: it.modality,
              quantity: it.item.quantity,
              barrelCents: it.item.unitCents,
              priceBasis: "barrel",
              priceOrigin: "import",
              source: "base44",
              confirmedAt: confirmedAt.toISOString(),
            },
          })
          .returning({ id: orderItems.id });
        if (delivered) {
          if (it.modality === "consignment") {
            if (status === "delivered") {
              await tx.insert(consignmentLines).values({ orderId: row.id, orderItemId: ir.id, customerId, variantId: variant.id, liters: it.liters, unitCents: it.item.unitCents, costPerLiterE4: variant.costPerLiterE4, delivered: it.item.quantity, deliveredAt });
            }
          } else {
            await tx.insert(cogsEntries).values({ orderId: row.id, orderItemId: ir.id, kind: it.modality, quantity: it.item.quantity, liters: it.liters * it.item.quantity, costCents: t.costCents, recognizedOn });
            if (it.modality === "sale") await tx.insert(revenueEntries).values({ orderId: row.id, orderItemId: ir.id, kind: "sale", amountCents: t.lineCents, recognizedOn });
          }
        }
      }
      for (const s of p.services) {
        await tx.insert(orderServices).values({ orderId: row.id, serviceId: serviceIds.get(s.key) ?? s.key, description: s.description, quantity: s.quantity, unitCents: s.unitCents, charged: true, ...(delivered ? { status: "done", doneAt: deliveredAt } : {}) });
      }
      if (delivered) {
        for (const e of [
          { kind: "service", amount: totals.servicesTotalCents },
          { kind: "fee", amount: totals.deliveryFeeCents + totals.additionsTotalCents },
          { kind: "discount", amount: -totals.discountCents },
        ]) {
          if (e.amount) await tx.insert(revenueEntries).values({ orderId: row.id, kind: e.kind, amountCents: e.amount, recognizedOn });
        }
      }

      // Cobrança e pagamentos
      if (status === "cancelled") continue;
      let chargeId: string | null = null;
      let open = 0;
      if (o.dueCents > 0) {
        const [ch] = await tx
          .insert(charges)
          .values({ orderId: row.id, customerId, kind: "order", description: `Pedido #${row.number}`, amountCents: o.dueCents, dueDate: boletoDue ?? o.deliveryDate ?? o.orderDate, boletoCode: o.boleto?.code || null, competenceDate: o.orderDate, createdBy: ctx.user.id })
          .returning({ id: charges.id });
        chargeId = ch.id;
        open = o.dueCents;
      }
      for (let i = 0; i < p.payments.length; i++) {
        const pay = p.payments[i];
        const alloc = chargeId ? Math.min(open, pay.amountCents) : 0;
        open -= alloc;
        const accountId = accountFor(pay.method);
        const [pr] = await tx
          .insert(payments)
          .values({
            orderId: row.id,
            customerId,
            amountCents: pay.amountCents,
            method: pay.method,
            accountId,
            receivedOn: pay.date,
            reference: o.code,
            notes: (pay.notes ? `${pay.notes} — importado do Base44` : "Importado do Base44").slice(0, 300),
            excessCents: pay.amountCents - alloc,
            userId: ctx.user.id,
            idempotencyKey: `base44:${o.code}:${i}`,
          })
          .returning({ id: payments.id });
        if (alloc > 0) await tx.insert(paymentAllocations).values({ paymentId: pr.id, chargeId: chargeId!, amountCents: alloc });
        await tx.insert(cashMovements).values({ accountId, direction: "in", amountCents: pay.amountCents, occurredOn: pay.date, kind: "payment", paymentId: pr.id, description: `Recebimento pedido #${row.number} (Base44)`, createdBy: ctx.user.id });
      }
      // Agenda só para entregas futuras ainda não feitas.
      if (status === "confirmed" && (o.deliveryDate ?? o.orderDate) >= today) await syncTasks(tx, row.id, ctx);
    }
    await tx.execute(sql`select app.sync_order_number_seq()`);
    await audit(tx, ctx, {
      action: "order.import",
      entity: "orders",
      entityId: null,
      data: { source: "base44", created: createdIds.length, existing: result.existing, errors: result.errors, newCustomers: toCreateCustomers.length, newProducts: newProducts.size, ids: createdIds },
    });
    result.created = createdIds.length;
    return result;
  });
}

function rank(how: OrderImportCustomer["how"]) {
  return { ambiguous: 0, similar: 1, none: 2, partial: 3, new: 4, chosen: 5, exact: 6 }[how];
}

function group<T>(list: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of list) {
    const k = key(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(x);
  }
  return m;
}
