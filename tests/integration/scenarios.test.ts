/**
 * Cenários de aceite (seção 14) executados contra PostgreSQL real (diskchopp_test),
 * pelos serviços de domínio, com RLS e papéis de banco ativos.
 */
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, todayISO } from "@/domain/dates";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getPool, withUser } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { cashMovements, charges, consignmentLines, customerPrices, customers, orders, payments, paymentAllocations, revenueEntries } from "@/server/db/schema";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { resetDatabase, seedBase, type SeedResult } from "@/server/seed";
import { ctxFor } from "@/server/seed-demo";
import type { Ctx } from "@/server/context";
import { getRoute, optimizeRoute } from "@/server/services/agenda";
import { listConsignments, registerConsignmentEvent } from "@/server/services/consignment";
import { quotePrices } from "@/server/services/products";
import { cancelOrder, confirmOrder, deleteDraft, dispatchOrder, getOrder, listOrders, recalculateOrder, saveOrder } from "@/server/services/orders";
import { registerPayment, reversePayment } from "@/server/services/payments";
import { approveCount, getCount, manualMovement, negativeStockPending, openCount, recordCountLines, stockBalances, submitCount } from "@/server/services/stock";
import { dashboard, salesReport } from "@/server/services/metrics";
import { renderOrderPdf } from "@/server/pdf/order-pdf";
import { commissionReport, deleteSeller, listSellers, saveSeller, setSellerActive } from "@/server/services/sellers";
import { listCustomers, saveCustomer, sellerCustomerCounts } from "@/server/services/customers";

let seed: SeedResult;
// Conexão do dono do schema (ignora RLS), usada só para conferir resultados.
const ownerPool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL });
const ownerDb = drizzle(ownerPool, { schema });
const owner = <T>(fn: (db: typeof ownerDb) => Promise<T>) => fn(ownerDb);
let admin: Ctx, commercial: Ctx, finance: Ctx, stock: Ctx, logistics: Ctx, logistics2: Ctx;
const today = todayISO();
const key = () => `t-${randomUUID()}`;

const addr = { street: "Rua Teste", number: "1", district: "Centro", city: "São Paulo", state: "SP", lat: -23.55, lng: -46.63 };

beforeAll(async () => {
  const url = process.env.MIGRATION_DATABASE_URL!;
  expect(url).toContain("diskchopp_test");
  await resetDatabase(url);
  seed = await seedBase(url);
  [admin, commercial, finance, stock, logistics, logistics2] = await Promise.all(
    ["admin", "commercial", "finance", "stock", "logistics", "logistics2"].map((k) => ctxFor(seed.users[k])),
  );
});

afterAll(async () => {
  await getPool().end();
  await ownerPool.end();
});

async function balanceOf(variantId: string) {
  const b = (await stockBalances(admin)).find((x) => x.variantId === variantId);
  if (!b) throw new Error("variante sem saldo");
  return b;
}

async function financeOf(orderId: string) {
  return (await getOrder(admin, orderId)).finance!;
}

describe("Preço: 300/550 e snapshot", () => {
  it("resolve 30 L = R$ 300 (variante do cliente) e 50 L = R$ 550 (preço por litro do produto)", async () => {
    const quotes = await withUser(admin.user.id, (tx) =>
      quotePrices(tx, seed.customers.bar, "fixed", [
        { variantId: seed.variants.pilsen30, modality: "sale" },
        { variantId: seed.variants.pilsen50, modality: "sale" },
      ]),
    );
    expect((quotes[0].result as { barrelCents: number; origin: string }).barrelCents).toBe(30000);
    expect((quotes[0].result as { barrelCents: number; origin: string }).origin).toBe("customer_variant");
    expect((quotes[1].result as { barrelCents: number; origin: string }).barrelCents).toBe(55000);
    expect((quotes[1].result as { barrelCents: number; origin: string }).origin).toBe("customer_product");
  });

  it("300 por barril ↔ 10/L; snapshot congelado após confirmação", async () => {
    const o = await saveOrder(admin, {
      customerId: seed.customers.restaurant,
      orderDate: today,
      deliveryAddress: addr,
      items: [{ variantId: seed.variants.pilsen30, modality: "sale", quantity: 1, manual: { basis: "barrel", value: 30000 }, manualReason: "Negociado" }],
    });
    await confirmOrder(admin, o.id, key());
    const before = await getOrder(admin, o.id);
    expect(before.items[0].barrelCents).toBe(30000);
    expect(before.items[0].pricePerLiterE4).toBe(100000);
    expect(before.items[0].priceOrigin).toBe("manual");
    // Muda a tabela do produto: o pedido confirmado não pode mudar.
    await owner(async (tx) => {
      await tx.execute(sql`update app.product_variants set price_fixed_e4 = 200000 where id = ${seed.variants.pilsen30}`);
    });
    const after = await getOrder(admin, o.id);
    expect(after.items[0].barrelCents).toBe(30000);
    expect(after.items[0].snapshot).toMatchObject({ liters: 30 });
    // Recalcular exige ação explícita e permissão.
    await expect(recalculateOrder(commercial, o.id, "teste")).rejects.toBeInstanceOf(ForbiddenError);
    await owner(async (tx) => {
      await tx.execute(sql`update app.product_variants set price_fixed_e4 = 120000 where id = ${seed.variants.pilsen30}`);
    });
  });

  it("valor manual exige permissão e motivo", async () => {
    await expect(
      saveOrder(stock, { customerId: seed.customers.bar, orderDate: today, items: [{ variantId: seed.variants.pilsen30, modality: "sale", quantity: 1 }] }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      saveOrder(admin, { customerId: seed.customers.bar, orderDate: today, items: [{ variantId: seed.variants.pilsen30, modality: "sale", quantity: 1, manual: { basis: "liter", value: 90000 } }] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("margem abaixo de 20% exige autorização e motivo", async () => {
    const below = { variantId: seed.variants.pilsen30, modality: "sale" as const, quantity: 1, manual: { basis: "liter" as const, value: 80000 }, manualReason: "Promoção" };
    await expect(saveOrder(admin, { customerId: seed.customers.bar, orderDate: today, items: [below] })).rejects.toBeInstanceOf(ValidationError);
    const ok = await saveOrder(admin, { customerId: seed.customers.bar, orderDate: today, items: [{ ...below, belowMarginReason: "Queima de lote" }] });
    expect(ok.id).toBeTruthy();
    await deleteDraft(admin, ok.id);
  });
});

describe("Fluxo vertical: venda + bonificação + consignação → expedição → consignação → pagamento", () => {
  let orderId: string;
  let lineId: string;

  it("confirma reservando estoque e expede com saída única", async () => {
    const p30 = await balanceOf(seed.variants.pilsen30);
    const p50 = await balanceOf(seed.variants.pilsen50);
    const v20 = await balanceOf(seed.variants.vinho20);
    const o = await saveOrder(commercial, {
      customerId: seed.customers.bar,
      orderDate: today,
      deliveryDate: today,
      deliveryWindowStart: "09:00",
      deliveryWindowEnd: "11:00",
      deliveryAddress: addr,
      driverId: seed.users.logistics,
      items: [
        { variantId: seed.variants.pilsen30, modality: "sale", quantity: 1 },
        { variantId: seed.variants.pilsen50, modality: "consignment", quantity: 2 },
        { variantId: seed.variants.vinho20, modality: "bonus", quantity: 1 },
      ],
    });
    orderId = o.id;
    const draft = await getOrder(admin, orderId);
    expect(draft.order.totals).toMatchObject({ salesSubtotalCents: 30000, consignedPotentialCents: 110000, dueTotalCents: 30000 });
    expect(draft.items.find((i) => i.modality === "bonus")!.lineCents).toBe(0);
    // Rascunho só simula: não reserva.
    expect((await balanceOf(seed.variants.pilsen30)).reserved).toBe(p30.reserved);

    const k = key();
    await confirmOrder(commercial, orderId, k);
    await confirmOrder(commercial, orderId, k); // duplo clique: idempotente
    expect((await balanceOf(seed.variants.pilsen30)).reserved).toBe(p30.reserved + 1);
    expect((await balanceOf(seed.variants.pilsen50)).reserved).toBe(p50.reserved + 2);

    await dispatchOrder(stock, orderId, key());
    const a30 = await balanceOf(seed.variants.pilsen30);
    const a50 = await balanceOf(seed.variants.pilsen50);
    const a20 = await balanceOf(seed.variants.vinho20);
    expect(a30.physical).toBe(p30.physical - 1);
    expect(a30.reserved).toBe(p30.reserved);
    expect(a50.physical).toBe(p50.physical - 2);
    expect(a50.atCustomers).toBe(p50.atCustomers + 2);
    expect(a20.physical).toBe(v20.physical - 1);
    const fin = await financeOf(orderId);
    expect(fin.dueCents).toBe(30000); // consignado ainda não é devido
    const lines = await listConsignments(admin, { customerId: seed.customers.bar });
    lineId = lines.find((l) => l.orderId === orderId)!.id;
  });

  it("2 barris consignados: consome 1 e devolve 1 apto", async () => {
    const before50 = await balanceOf(seed.variants.pilsen50);
    const k = key();
    await registerConsignmentEvent(commercial, { lineId, kind: "consume", quantity: 1, idempotencyKey: k });
    await registerConsignmentEvent(commercial, { lineId, kind: "consume", quantity: 1, idempotencyKey: k }); // reprocesso
    await registerConsignmentEvent(commercial, { lineId, kind: "return_ok", quantity: 1, idempotencyKey: key() });
    await expect(registerConsignmentEvent(commercial, { lineId, kind: "consume", quantity: 1, idempotencyKey: key() })).rejects.toBeInstanceOf(ValidationError);
    const [line] = await owner((tx) => tx.select().from(consignmentLines).where(eq(consignmentLines.id, lineId)));
    expect(line).toMatchObject({ delivered: 2, consumed: 1, returnedOk: 1, returnedLoss: 0 });
    const fin = await financeOf(orderId);
    expect(fin.dueCents).toBe(30000 + 55000);
    expect(fin.consignment.dueCents).toBe(55000);
    const after50 = await balanceOf(seed.variants.pilsen50);
    expect(after50.physical).toBe(before50.physical + 1);
    expect(after50.atCustomers).toBe(before50.atCustomers - 2);
    const rev = await owner((tx) => tx.select().from(revenueEntries).where(eq(revenueEntries.orderId, orderId)));
    expect(rev.reduce((a, r) => a + r.amountCents, 0)).toBe(85000);
  });

  it("pagamento registrado dentro da consignação aparece uma vez no financeiro", async () => {
    const k = key();
    const input = { orderId, amountCents: 55000, method: "pix", accountId: seed.accounts.bank, receivedOn: today, consignmentLineId: lineId, idempotencyKey: k };
    const p1 = await registerPayment(finance, input);
    const p2 = await registerPayment(finance, input);
    expect(p2.paymentId).toBe(p1.paymentId);
    const pays = await owner((tx) => tx.select().from(payments).where(eq(payments.orderId, orderId)));
    expect(pays).toHaveLength(1);
    const cash = await owner((tx) => tx.select().from(cashMovements).where(eq(cashMovements.paymentId, p1.paymentId)));
    expect(cash).toHaveLength(1);
    const fin = await financeOf(orderId);
    expect(fin.consignment.status).toBe("paid");
    expect(fin.mainStatus).toBe("open");
  });
});

describe("Pagamentos 300 + 200, estorno e duplo clique", () => {
  let orderId: string;
  it("parciais, quitação, estorno com motivo e proteção contra replay", async () => {
    const o = await saveOrder(admin, {
      customerId: seed.customers.restaurant,
      orderDate: today,
      deliveryAddress: addr,
      items: [{ variantId: seed.variants.pilsen50, modality: "sale", quantity: 1, manual: { basis: "barrel", value: 50000 }, manualReason: "Fechado em 500" }],
    });
    orderId = o.id;
    await confirmOrder(admin, orderId, key());
    expect((await financeOf(orderId)).dueCents).toBe(50000);
    const k1 = key();
    const pay = { orderId, method: "pix", accountId: seed.accounts.bank, receivedOn: today };
    const [r1, r1b] = await Promise.all([registerPayment(finance, { ...pay, amountCents: 30000, idempotencyKey: k1 }), registerPayment(finance, { ...pay, amountCents: 30000, idempotencyKey: k1 })]);
    expect(r1.paymentId).toBe(r1b.paymentId);
    expect((await financeOf(orderId)).status).toBe("partial");
    const r2 = await registerPayment(finance, { ...pay, amountCents: 20000, idempotencyKey: key() });
    let fin = await financeOf(orderId);
    expect(fin.paidCents).toBe(50000);
    expect(fin.status).toBe("paid");

    await expect(reversePayment(finance, { paymentId: r2.paymentId, reason: "x" })).rejects.toBeInstanceOf(ValidationError);
    await expect(reversePayment(commercial, { paymentId: r2.paymentId, reason: "Pix devolvido" })).rejects.toBeInstanceOf(ForbiddenError);
    const rk = key();
    await Promise.allSettled([
      reversePayment(finance, { paymentId: r2.paymentId, reason: "Pix devolvido", idempotencyKey: rk }),
      reversePayment(finance, { paymentId: r2.paymentId, reason: "Pix devolvido", idempotencyKey: rk }),
    ]);
    // Segundo estorno do mesmo recebimento não gera novo lançamento.
    await expect(reversePayment(finance, { paymentId: r2.paymentId, reason: "Pix devolvido de novo", idempotencyKey: key() })).resolves.toMatchObject({ already: true });
    fin = await financeOf(orderId);
    expect(fin.paidCents).toBe(30000);
    expect(fin.status).toBe("partial");
    const rows = await owner((tx) => tx.select().from(payments).where(eq(payments.orderId, orderId)));
    expect(rows.map((r) => r.amountCents).sort((a, b) => a - b)).toEqual([-20000, 20000, 30000]);
  });

  it("excedente é explícito", async () => {
    await registerPayment(finance, { orderId, method: "cash", accountId: seed.accounts.cash, receivedOn: today, amountCents: 25000, idempotencyKey: key() });
    const fin = await financeOf(orderId);
    expect(fin.status).toBe("overpaid");
    expect(fin.excessCents).toBe(5000);
  });
});

describe("Crédito 999,99 (2x) vs 1.000,00 (3x)", () => {
  async function planFor(cents: number, installments: number) {
    const o = await saveOrder(admin, {
      customerId: seed.customers.restaurant,
      orderDate: today,
      items: [{ variantId: seed.variants.ipa50, modality: "sale", quantity: 1, manual: { basis: "barrel", value: cents }, manualReason: "Teste de parcelamento" }],
      paymentPlan: [{ method: "credit", amountCents: cents, installments }],
    });
    const [row] = await owner((tx) => tx.select({ plan: orders.paymentPlan }).from(orders).where(eq(orders.id, o.id)));
    await deleteDraft(admin, o.id);
    return (row.plan as { credit: { interestCents: number; interestFreeMax: number; totalCustomerCents: number } }[])[0].credit;
  }
  it("999,99 em 3x tem juros; 1.000,00 em 3x não", async () => {
    const a2 = await planFor(99999, 2);
    expect(a2.interestFreeMax).toBe(2);
    expect(a2.interestCents).toBe(0);
    const a3 = await planFor(99999, 3);
    expect(a3.interestCents).toBeGreaterThan(0);
    const b3 = await planFor(100000, 3);
    expect(b3.interestFreeMax).toBe(3);
    expect(b3.interestCents).toBe(0);
    expect(b3.totalCustomerCents).toBe(100000);
  });
});

describe("Boleto + PDF aberto pela logística", () => {
  let orderId: string;
  it("vencimento em dias corridos e PDF sem dados internos", async () => {
    const o = await saveOrder(commercial, {
      customerId: seed.customers.maria,
      orderDate: today,
      eventDate: addDays(today, 2),
      deliveryDate: addDays(today, 2),
      deliveryAddress: addr,
      driverId: seed.users.logistics,
      internalNotes: "SEGREDO-INTERNO",
      deliveryNotes: "Tocar a campainha",
      items: [{ variantId: seed.variants.pilsen30, modality: "sale", quantity: 1 }],
      paymentPlan: [{ method: "boleto", amountCents: 42000, boleto: { issueDate: "2026-01-30", days: 30, code: "0000.1111" } }],
    });
    orderId = o.id;
    await confirmOrder(commercial, orderId, key());
    const [ch] = await owner((tx) => tx.select().from(charges).where(eq(charges.orderId, orderId)));
    expect(ch.dueDate).toBe("2026-03-01");
    expect(ch.boletoCode).toBe("0000.1111");
    // Baixa só com recebimento confirmado: sem pagamento o boleto segue em aberto.
    expect((await financeOf(orderId)).status).toBe("open");

    const view = await getOrder(logistics, orderId);
    expect(view.order.internalNotes).toBe("");
    expect(view.finance).toBeNull();
    expect(view.items[0].costCents).toBeNull();
    expect(view.items[0].barrelCents).toBeNull();

    const pdf = await renderOrderPdf(logistics, orderId);
    const text = pdf.text;
    expect(text).toContain("Tocar a campainha");
    expect(text).not.toContain("SEGREDO-INTERNO");
    expect(pdf.bytes.subarray(0, 5).toString()).toBe("%PDF-");
    // Padrão: A4, duas vias (cliente e JK CHOPP), modelo laranja.
    expect(text).toContain("VIA DO CLIENTE");
    expect(text).toContain("VIA DA JK CHOPP");
    expect(pdf.bytes.toString("latin1")).toMatch(/MediaBox \[0 0 595\.28 841\.89\]/);
    // 2 vias = 2 folhas A4, cada uma com termo e assinaturas completos.
    expect(pdf.pages).toBe(2);
    expect(text.match(/TERMO DE RESPONSABILIDADE/g)?.length).toBe(4);
    expect(text.match(/Assinatura do Cliente/g)?.length).toBe(2);
    expect(text.match(/Entrega realizada em/g)?.length).toBe(2);
    expect(text.match(/Itens do pedido/gi)?.length).toBe(2);
    expect(text.match(/TERMO DE RESPONSABILIDADE: O cliente assume a responsabilidade pela guarda/g)?.length).toBe(2);
    expect(text).toContain("ressalvados os defeitos próprios dos equipamentos e o desgaste natural.");
    // Sem rodapé: nada de "Documento gerado", número de página ou repetição do código/via no pé.
    expect(text).not.toContain("Documento gerado");
    expect(text).not.toMatch(/Página \d/);
    // O fechamento é o último bloco impresso da via.
    expect(text.trimEnd().endsWith("às   ____ : ____")).toBe(true);
    expect(pdf.filename).toMatch(/^Pedido PED-\d{6}-\d{5} - .+\.pdf$/);
    expect(pdf.filename).not.toMatch(/Via/);
    // Código legado do boleto (não é linha digitável) sai como código de identificação.
    expect(text).toContain("Código do boleto 0000.1111");
    // Endereço de entrega impresso uma vez por via.
    expect(text.match(/Rua Teste, 1/g)?.length).toBe(2);
    const single = await renderOrderPdf(logistics, orderId, { via: "cliente", color: "pb" });
    expect(single.pages).toBe(1);
    expect(single.text).toContain("VIA DO CLIENTE");
    expect(single.text).not.toContain("VIA DA JK CHOPP");
    expect(single.filename).toMatch(/ - Via Cliente\.pdf$/);
    expect(single.bytes.length).toBeLessThan(pdf.bytes.length);
    const jk = await renderOrderPdf(logistics, orderId, { via: "jk" });
    expect(jk.pages).toBe(1);
    expect(jk.filename).toMatch(/ - Via JK CHOPP\.pdf$/);
    // Outro entregador, sem tarefa no pedido, não abre o PDF.
    await expect(renderOrderPdf(logistics2, orderId)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("PDF: acréscimos discriminados, código do boleto e local de entrega", () => {
  it("lista cada acréscimo, preserva 000123 e usa só o endereço de entrega", async () => {
    const other = { street: "Avenida do Evento", number: "999", complement: "Salão 2", district: "Jardins", city: "São Paulo", state: "SP", zip: "01400-000" };
    const o = await saveOrder(admin, {
      customerId: seed.customers.restaurant,
      orderDate: today,
      deliveryDate: addDays(today, 1),
      deliveryAddress: other,
      eventLocation: "Salão de Festas Aurora",
      items: [{ variantId: seed.variants.pilsen30, modality: "sale", quantity: 1 }],
      deliveryFeeCents: 1500,
      additions: [
        { label: "Taxa Boleto", amountCents: 299 },
        { label: "Gelo extra", amountCents: 1000 },
      ],
      paymentPlan: [{ method: "boleto", amountCents: 0, boleto: { issueDate: today, days: 3, idCode: "000123" } }],
    }).catch((e) => {
      throw new Error(JSON.stringify((e as { fields?: unknown }).fields ?? String(e)));
    });
    const [row] = await owner((tx) => tx.select({ plan: orders.paymentPlan, totals: orders.totals }).from(orders).where(eq(orders.id, o.id)));
    expect((row.plan as { boleto: { idCode: string } }[])[0].boleto.idCode).toBe("000123");
    const pdf = await renderOrderPdf(admin, o.id);
    expect(pdf.text).toContain("Taxa Boleto");
    expect(pdf.text).toContain("Gelo extra");
    expect(pdf.text).toMatch(/Taxa Boleto\n\+ R\$\s2,99/);
    expect(pdf.text).toMatch(/Gelo extra\n\+ R\$\s10,00/);
    expect(pdf.text).toContain("Taxa de entrega");
    expect(pdf.text).toContain("Código do boleto 000123");
    // Local do evento = endereço de entrega: só o endereço sai, sem um "local" à parte.
    expect(pdf.text).not.toContain("Salão de Festas Aurora");
    expect(pdf.text).toContain("Avenida do Evento, 999");
    // Com endereço de entrega, o endereço do cliente não sai no PDF.
    expect(pdf.text).not.toContain("ENDEREÇO CADASTRAL");
    expect(pdf.text).not.toContain("ENDEREÇO DO CLIENTE");
    expect(pdf.filename).toMatch(/^Orçamento ORC-/);
    await deleteDraft(admin, o.id);
  });

  it("taxa do boleto entra no total como acréscimo, com prazo e vencimento automático no PDF", async () => {
    const issue = today;
    const o = await saveOrder(admin, {
      customerId: seed.customers.restaurant,
      orderDate: today,
      items: [{ variantId: seed.variants.pilsen30, modality: "sale", quantity: 1 }],
      additions: [{ label: "Taxa do boleto", amountCents: 999 }, { label: "Gelo extra", amountCents: 1000 }],
      paymentPlan: [{ method: "boleto", amountCents: 0, boleto: { issueDate: issue, days: 10, idCode: "4455", feeCents: 350 } }],
    }).catch((e) => {
      throw new Error(JSON.stringify((e as { fields?: unknown }).fields ?? String(e)));
    });
    const [row] = await owner((tx) => tx.select({ plan: orders.paymentPlan, additions: orders.additions, totals: orders.totals }).from(orders).where(eq(orders.id, o.id)));
    // A taxa digitada à mão com o mesmo nome é substituída pela taxa da forma de pagamento.
    expect(row.additions).toEqual([
      { label: "Gelo extra", amountCents: 1000, serviceId: null },
      { label: "Taxa do boleto", amountCents: 350, serviceId: null },
    ]);
    expect((row.totals as { additionsTotalCents: number }).additionsTotalCents).toBe(1350);
    const b = (row.plan as { boleto: { dueDate: string; feeCents: number } }[])[0].boleto;
    expect(b).toMatchObject({ dueDate: addDays(issue, 10), feeCents: 350 });
    const pdf = await renderOrderPdf(admin, o.id);
    expect(pdf.text).toContain("Código do boleto 4455");
    expect(pdf.text).toContain("Prazo 10 dias corridos");
    expect(pdf.text).toContain(`Vencimento ${addDays(issue, 10).split("-").reverse().join("/")}`);
    expect(pdf.text).toMatch(/Taxa do boleto R\$\s3,50/);
    expect(pdf.text).toMatch(/Taxa do boleto\n\+ R\$\s3,50/);
    await deleteDraft(admin, o.id);
  });

  it("evento: PDF traz a regra dos equipamentos inclusos", async () => {
    const o = await saveOrder(admin, {
      customerId: seed.customers.maria,
      orderDate: today,
      items: [{ variantId: seed.variants.pilsen30, modality: "sale", quantity: 1 }],
    }).catch((e) => {
      throw new Error(JSON.stringify((e as { fields?: unknown }).fields ?? String(e)));
    });
    const pdf = await renderOrderPdf(admin, o.id);
    expect(pdf.text).toContain("EQUIPAMENTOS:");
    expect(pdf.text).toContain("1 (uma) chopeira, 1 (um) cilindro de CO2, 1 (uma) pingadeira e os barris");
    await deleteDraft(admin, o.id);
  });
});

describe("Vendedores: indicação no cliente, PDF e comissão por litro", () => {
  it("cadastra vendedor, vincula cliente, sai no PDF e calcula R$ 1/L ou R$ 2/L a partir de 200 L", async () => {
    const sellerId = await saveSeller(admin, { name: "Vendedor Exemplo", phone: "(11) 98888-7777" });
    await expect(saveSeller(admin, { name: "vendedor  exemplo" })).rejects.toBeInstanceOf(ConflictError);
    await expect(saveSeller(logistics, { name: "Outro" })).rejects.toBeInstanceOf(ForbiddenError);

    const big = await saveCustomer(admin, { kind: "event", name: "Cliente Indicado Grande", address: addr, sellerId });
    const small = await saveCustomer(admin, { kind: "event", name: "Cliente Indicado Pequeno", address: addr, sellerId });
    const bySeller = await listCustomers(admin, { kind: "event", sellerId });
    expect(bySeller.rows.map((c) => c.name).sort()).toEqual(["Cliente Indicado Grande", "Cliente Indicado Pequeno"]);
    expect(bySeller.rows[0].sellerName).toBe("Vendedor Exemplo");
    const none = await listCustomers(admin, { kind: "event", sellerId: "none", q: "Cliente Indicado" });
    expect(none.rows).toHaveLength(0);
    expect(await sellerCustomerCounts(admin, sellerId)).toEqual({ fixed: 0, event: 2 });
    const [c] = await owner((tx) => tx.select({ sellerId: customers.sellerId }).from(customers).where(eq(customers.id, big)));
    expect(c.sellerId).toBe(sellerId);

    const mk = async (customerId: string, items: { variantId: string; modality: "sale" | "bonus"; quantity: number }[]) => {
      const o = await saveOrder(admin, { customerId, orderDate: today, deliveryDate: addDays(today, 1), deliveryAddress: addr, items });
      await confirmOrder(admin, o.id, key());
      return o.id;
    };
    // 7 × 30 L = 210 L vendidos (+ 1 barril bonificado, que não conta) → R$ 2/L = R$ 420
    const bigOrder = await mk(big, [
      { variantId: seed.variants.pilsen30, modality: "sale", quantity: 7 },
      { variantId: seed.variants.pilsen30, modality: "bonus", quantity: 1 },
    ]);
    // 2 × 30 L = 60 L → R$ 1/L = R$ 60
    await mk(small, [{ variantId: seed.variants.pilsen30, modality: "sale", quantity: 2 }]);
    // Pedido cancelado não conta
    const cancelled = await mk(small, [{ variantId: seed.variants.pilsen30, modality: "sale", quantity: 5 }]);
    await cancelOrder(admin, cancelled, { reason: "Cliente desistiu" });

    const r = await commissionReport(admin, today.slice(0, 7), sellerId);
    expect(r.sellers).toHaveLength(1);
    const s = r.sellers[0];
    expect(s.customers.map((x) => [x.customerName, x.liters, x.rateCents, x.commissionCents])).toEqual([
      ["Cliente Indicado Grande", 210, 200, 42000],
      ["Cliente Indicado Pequeno", 60, 100, 6000],
    ]);
    expect(r.totalCents).toBe(48000);
    expect(r.totalLiters).toBe(270);

    const pdf = await renderOrderPdf(admin, bigOrder);
    expect(pdf.text).toContain("VENDEDOR");
    expect(pdf.text).toContain("Vendedor Exemplo");

    // Com clientes vinculados não exclui; desativado continua na comissão
    await expect(deleteSeller(admin, sellerId)).rejects.toBeInstanceOf(ValidationError);
    await setSellerActive(admin, sellerId, false);
    expect((await listSellers(admin)).find((x) => x.id === sellerId)).toMatchObject({ active: false, customers: 2 });
    expect((await commissionReport(admin, today.slice(0, 7), sellerId)).totalCents).toBe(48000);

    // Vendedor sem clientes pode ser excluído
    const temp = await saveSeller(admin, { name: "Vendedor Temporário" });
    await deleteSeller(admin, temp);
    expect((await listSellers(admin)).some((x) => x.id === temp)).toBe(false);
  });
});

describe("Preços negociados: excluir", () => {
  it("apaga a regra, registra auditoria e exige permissão", async () => {
    const [rule] = await owner((tx) => tx.select().from(customerPrices).where(eq(customerPrices.customerId, seed.customers.bar)).limit(1));
    expect(rule).toBeTruthy();
    const { deleteCustomerPrice } = await import("@/server/services/customers");
    await expect(deleteCustomerPrice(logistics, rule.id)).rejects.toBeInstanceOf(ForbiddenError);
    await deleteCustomerPrice(admin, rule.id);
    const after = await owner((tx) => tx.select().from(customerPrices).where(eq(customerPrices.id, rule.id)));
    expect(after).toHaveLength(0);
    const log = await owner((tx) => tx.execute(sql`select count(*)::int n from app.audit_log where action = 'price.customer_delete'`));
    expect((log.rows[0] as { n: number }).n).toBeGreaterThan(0);
  });
});

describe("Importação de clientes", () => {
  it("prévia não grava; importa válidos, ignora duplicados e erros; exige permissão", async () => {
    const { importCustomers } = await import("@/server/services/customers");
    const [bar] = await owner((tx) => tx.select().from(customers).where(eq(customers.id, seed.customers.bar)));
    const rows = [
      { line: 2, name: "Importado CNPJ", document: "45.230.091/0001-90", phone: "(11) 97777-0001", city: "Santos", state: "sp", kind: "fixed" as const },
      { line: 3, name: "Importado sem doc", phone: "11 96666-0002", contactName: "Ana" },
      { line: 4, name: "Repetido na planilha", document: "45230091000190" },
      { line: 5, name: "CNPJ inválido", document: "45.230.091/0001-91" },
      { line: 6, name: "X" },
      { line: 7, name: "E-mail ruim", email: "nao-e-email" },
      ...(bar.document ? [{ line: 8, name: "Bar duplicado", document: bar.document }] : []),
    ];
    await expect(importCustomers(logistics, { defaultKind: "event", dryRun: true, rows })).rejects.toBeInstanceOf(ForbiddenError);
    const count = async () => (await owner((tx) => tx.select({ id: customers.id }).from(customers))).length;
    const before = await count();
    const preview = await importCustomers(admin, { defaultKind: "event", dryRun: true, rows });
    expect(await count()).toBe(before);
    expect(preview.rows.filter((r) => r.status === "ok").map((r) => r.line), JSON.stringify(preview.rows)).toEqual([2, 3]);
    expect(preview.created).toBe(2);
    expect(preview.rows.find((r) => r.line === 4)).toMatchObject({ status: "duplicate", message: "Repetido na planilha (igual à linha 2)" });
    expect(preview.rows.find((r) => r.line === 5)?.message).toMatch(/CNPJ/);
    expect(preview.rows.find((r) => r.line === 6)?.status).toBe("error");
    expect(preview.rows.find((r) => r.line === 7)?.message).toMatch(/E-mail/);
    if (bar.document) expect(preview.rows.find((r) => r.line === 8)?.status).toBe("duplicate");

    const res = await importCustomers(admin, { defaultKind: "event", dryRun: false, rows });
    expect(res.created).toBe(2);
    expect(await count()).toBe(before + 2);
    const [a] = await owner((tx) => tx.select().from(customers).where(eq(customers.name, "Importado CNPJ")));
    expect(a).toMatchObject({ kind: "fixed", document: "45230091000190", phone: "11977770001", partnershipStage: "active", funnelStage: null });
    expect((a.address as { state: string }).state).toBe("SP");
    const [b] = await owner((tx) => tx.select().from(customers).where(eq(customers.name, "Importado sem doc")));
    expect(b).toMatchObject({ kind: "event", funnelStage: "new" });
    expect(b.contacts).toEqual([{ name: "Ana", phone: "" }]);

    // Reimportar a mesma planilha não duplica nada.
    const again = await importCustomers(admin, { defaultKind: "event", dryRun: false, rows });
    expect(again.created).toBe(0);
    expect(await count()).toBe(before + 2);
    const log = await owner((tx) => tx.execute(sql`select count(*)::int n from app.audit_log where action = 'customer.import'`));
    expect((log.rows[0] as { n: number }).n).toBe(1);
  });
});

describe("Importação de pedidos (Base44)", () => {
  it("prévia sem gravar; importa com número, status, cobrança e pagamentos; reimportação não duplica", async () => {
    const { importOrders } = await import("@/server/services/order-import");
    const { agendaTasks, products, technicalServices } = schema;
    const future = addDays(today, 5);
    const P = ["Nº do pedido", "Data do pedido", "Data de entrega", "Cliente", "Tipo de cliente", "Status do pedido", "Forma de pagamento", "Valor total", "Valor líquido a pagar", "Já pago", "Boleto: vencimento", "Boleto: código", "Observações internas"];
    const I = ["Nº do pedido", "Produto", "Marca", "Estilo", "Tamanho (L)", "Unidade", "Quantidade", "Preço unitário", "Desconto", "Acréscimo", "Valor do item", "Tipo do item", "Avulso", "Consignação: status", "Observação do item"];
    const sheets = [
      { name: "Resumo", rows: [["Resumo"], ["Pedidos encontrados", "4"]] },
      {
        name: "Pedidos",
        rows: [
          P,
          ["PED-202612-09001", "2026-12-01", "2026-12-02 10:00", "BAR DO ZE", "Ponto fixo", "Entregue", "PIX", "740", "740", "300", "", "", "Ligar antes"],
          ["PED-202612-09002", "2026-12-03", `${future} 15:00`, "Cliente Novo Importado", "Evento", "Confirmado", "Boleto", "1100", "500", "0", future, "77", ""],
          ["PED-202612-09003", "2026-12-04", "2026-12-05", "Maria Eventos", "Evento", "Cancelado", "PIX", "400", "400", "0", "", "", ""],
          ["PED-202612-09004", "2026-12-05", "2026-12-06", "Restaurante Sabor da Serra", "Ponto fixo", "Recolhido", "Dinheiro", "750", "750", "750", "", "", ""],
        ],
      },
      {
        name: "Itens",
        rows: [
          I,
          ["PED-202612-09001", "Pilsen Clássica", "JK Premium", "Pilsen", "30", "barril", "2", "360", "0", "0", "720", "venda", "Não", "pendente", ""],
          ["PED-202612-09001", "Coca cola 2L", "", "", "0", "Unidade", "2", "10", "0", "0", "20", "venda", "Sim", "pendente", ""],
          ["PED-202612-09002", "Pilsen Clássica", "JK Premium", "Pilsen", "50", "barril", "1", "600", "0", "0", "600", "consignado", "Não", "pendente", ""],
          ["PED-202612-09002", "PILSEN CLASSICA", "JK Premium", "Pilsen", "50", "barril", "1", "480", "0", "20", "500", "venda", "Não", "pendente", "Taxa de entrega"],
          ["PED-202612-09003", "IPA Lupulada", "Serra Alta", "IPA", "30", "barril", "1", "400", "0", "0", "400", "venda", "Não", "pendente", ""],
          ["PED-202612-09004", "JK ULTRA", "ULTRA", "Pilsen", "50", "barril", "1", "700", "0", "0", "700", "venda", "Não", "pendente", ""],
        ],
      },
      { name: "Serviços e equipamentos", rows: [["Nº do pedido", "Tipo", "Descrição", "Quantidade", "Valor unitário", "Valor total"], ["PED-202612-09004", "Serviço", "Visita técnica importada", "1", "50", "50"]] },
      {
        name: "Pagamentos",
        rows: [
          ["Nº do pedido", "Data do pagamento", "Tipo", "Valor", "Forma", "Observação"],
          ["PED-202612-09001", "2026-12-02 11:00", "Pagamento", "300", "PIX", ""],
          ["PED-202612-09004", "2026-12-06 09:00", "Pagamento", "750", "Dinheiro", ""],
          ["PED-202612-09004", "2026-12-06 09:05", "Estorno", "750", "Dinheiro", "Estorno do pagamento"],
          ["PED-202612-09004", "2026-12-06 09:10", "Pagamento", "750", "Dinheiro", ""],
        ],
      },
    ];
    await expect(importOrders(logistics, { dryRun: true, sheets })).rejects.toBeInstanceOf(ForbiddenError);
    const countOrders = async () => (await owner((db) => db.select({ id: orders.id }).from(orders))).length;
    const before = await countOrders();
    const pre = await importOrders(admin, { dryRun: true, sheets });
    expect(await countOrders()).toBe(before);
    expect(pre.rows.map((r) => r.result), JSON.stringify(pre.rows)).toEqual(["create", "create", "create", "create"]);
    expect(pre.totals).toMatchObject({ orders: 4, cancelled: 1, dueCents: 199000, paidCents: 105000, pendingCents: 94000 });
    expect(pre.newCustomers).toEqual(["Cliente Novo Importado"]);
    expect(pre.newProducts).toEqual(["JK ULTRA"]);
    expect(pre.newServices).toEqual(["Visita técnica importada"]);
    expect(pre.loose).toEqual(["Coca cola 2L"]);
    expect(pre.customers.find((c) => c.client === "BAR DO ZE")).toMatchObject({ how: "partial", customerId: seed.customers.bar });

    const res = await importOrders(admin, { dryRun: false, sheets });
    expect(res.created).toBe(4);
    const imported = await owner((db) => db.select().from(orders).where(sql`${orders.externalRef} like 'PED-202612-09%'`));
    const byNum = new Map(imported.map((o) => [o.number, o]));
    expect([...byNum.keys()].sort()).toEqual([9001, 9002, 9003, 9004]);
    const o1 = byNum.get(9001)!;
    expect(o1).toMatchObject({ status: "delivered", customerId: seed.customers.bar, dueTotalCents: 74000 });
    expect(o1.internalNotes).toContain("Ligar antes");
    expect(await financeOf(o1.id)).toMatchObject({ dueCents: 74000, paidCents: 30000 });
    const rev1 = await owner((db) => db.select().from(revenueEntries).where(eq(revenueEntries.orderId, o1.id)));
    expect(rev1.reduce((a, r) => a + r.amountCents, 0)).toBe(74000);
    const o2 = byNum.get(9002)!;
    expect(o2.status).toBe("confirmed");
    expect(o2.deliveryFeeCents).toBe(2000);
    expect(o2.consignedPotentialCents).toBe(60000);
    const [ch2] = await owner((db) => db.select().from(charges).where(eq(charges.orderId, o2.id)));
    expect(ch2).toMatchObject({ amountCents: 50000, dueDate: future, boletoCode: "77" });
    expect((await owner((db) => db.select().from(agendaTasks).where(eq(agendaTasks.orderId, o2.id)))).length).toBeGreaterThan(0);
    const [newCust] = await owner((db) => db.select().from(customers).where(eq(customers.id, o2.customerId)));
    expect(newCust).toMatchObject({ name: "Cliente Novo Importado", kind: "event" });
    const o3 = byNum.get(9003)!;
    expect(o3.status).toBe("cancelled");
    expect(await owner((db) => db.select().from(charges).where(eq(charges.orderId, o3.id)))).toHaveLength(0);
    const o4 = byNum.get(9004)!;
    expect(o4.status).toBe("closed");
    const pays4 = await owner((db) => db.select().from(payments).where(eq(payments.orderId, o4.id)));
    expect(pays4.map((p) => p.amountCents)).toEqual([75000]);
    const ultra = await owner((db) => db.select().from(products).where(eq(products.name, "JK ULTRA")));
    expect(ultra.length).toBe(1);
    // Produto só do histórico do Base44: entra inativo, fora da escolha de produto do pedido.
    expect(ultra[0].status).toBe("inactive");
    expect((await owner((db) => db.select().from(technicalServices).where(eq(technicalServices.name, "Visita técnica importada")))).length).toBe(1);

    const again = await importOrders(admin, { dryRun: false, sheets });
    expect(again).toMatchObject({ created: 0, existing: 4 });
    const next = await saveOrder(admin, { customerId: seed.customers.bar, orderDate: today, items: [{ variantId: seed.variants.pilsen30, modality: "sale", quantity: 1 }] });
    expect(next.number).toBeGreaterThan(9004);
  });
});

describe("Excluir pedido", () => {
  it("confirmado: cancela, libera reserva e some das listas; exige motivo e permissão; bloqueia com recebimento", async () => {
    const { deleteOrder } = await import("@/server/services/orders");
    const mk = async () => {
      const o = await saveOrder(admin, {
        customerId: seed.customers.restaurant,
        orderDate: today,
        deliveryAddress: addr,
        items: [{ variantId: seed.variants.pilsen50, modality: "sale", quantity: 1 }],
      });
      await confirmOrder(admin, o.id, key());
      return o.id;
    };
    const before = await balanceOf(seed.variants.pilsen50);
    const id = await mk();
    expect((await balanceOf(seed.variants.pilsen50)).available).toBe(before.available - 1);
    await expect(deleteOrder(admin, id, { reason: "" })).rejects.toBeInstanceOf(ValidationError);
    await expect(deleteOrder(logistics, id, { reason: "Pedido de teste" })).rejects.toBeInstanceOf(ForbiddenError);
    await deleteOrder(admin, id, { reason: "Pedido de teste" });
    expect((await balanceOf(seed.variants.pilsen50)).available).toBe(before.available);
    const [row] = await owner((tx) => tx.select().from(orders).where(eq(orders.id, id)));
    expect(row.status).toBe("cancelled");
    expect(row.deletedAt).toBeTruthy();
    expect(row.deleteReason).toBe("Pedido de teste");
    const list = await listOrders(admin, { pageSize: 200 });
    expect(list.rows.some((r) => r.id === id)).toBe(false);
    await expect(deleteOrder(admin, id, { reason: "de novo" })).rejects.toBeInstanceOf(NotFoundError);
    const log = await owner((tx) => tx.execute(sql`select count(*)::int n from app.audit_log where action = 'order.delete' and entity_id = ${id}`));
    expect((log.rows[0] as { n: number }).n).toBe(1);

    // Com recebimento: precisa estornar antes.
    const id2 = await mk();
    const p = await registerPayment(finance, { orderId: id2, method: "pix", accountId: seed.accounts.bank, receivedOn: today, amountCents: 1000, idempotencyKey: key() });
    await cancelOrder(admin, id2, { reason: "Cliente desistiu" });
    await expect(deleteOrder(admin, id2, { reason: "Teste" })).rejects.toBeInstanceOf(ConflictError);
    await reversePayment(finance, { paymentId: p.paymentId, reason: "Pix devolvido" });
    await deleteOrder(admin, id2, { reason: "Teste" });

    // Expedido: precisa cancelar antes.
    const id3 = await mk();
    await dispatchOrder(stock, id3, key());
    await expect(deleteOrder(admin, id3, { reason: "Teste" })).rejects.toBeInstanceOf(ConflictError);

    // Rascunho: apagado de vez.
    const d = await saveOrder(admin, { customerId: seed.customers.restaurant, orderDate: today, items: [] });
    await deleteOrder(admin, d.id, { reason: "Rascunho" });
    expect(await owner((tx) => tx.select().from(orders).where(eq(orders.id, d.id)))).toHaveLength(0);
  });
});

describe("Venda com estoque zero", () => {
  it("permite expedir e sinaliza estoque negativo para regularização", async () => {
    const before = await balanceOf(seed.variants.weiss30);
    expect(before.physical).toBe(0);
    const o = await saveOrder(admin, {
      customerId: seed.customers.bar,
      orderDate: today,
      items: [{ variantId: seed.variants.weiss30, modality: "sale", quantity: 2 }],
    });
    await confirmOrder(admin, o.id, key());
    expect((await balanceOf(seed.variants.weiss30)).available).toBe(-2);
    await dispatchOrder(stock, o.id, key());
    const after = await balanceOf(seed.variants.weiss30);
    expect(after.physical).toBe(-2);
    expect(after.negative).toBe(true);
    const pend = await negativeStockPending(stock);
    expect(pend.some((p) => p.variantId === seed.variants.weiss30)).toBe(true);
    await manualMovement(stock, { variantId: seed.variants.weiss30, kind: "entry", quantity: 2, reason: "Compra regularizada", idempotencyKey: key() });
    expect((await balanceOf(seed.variants.weiss30)).negative).toBe(false);
  });
});

describe("Contagem semanal com movimento concorrente, aprovada uma vez", () => {
  it("ajusta pela divergência no corte e não duplica ajuste", async () => {
    const countId = await openCount(stock, {});
    await expect(openCount(stock, {})).rejects.toBeInstanceOf(ConflictError);
    // Movimento após o corte: não pode distorcer a divergência.
    await manualMovement(stock, { variantId: seed.variants.ipa30, kind: "entry", quantity: 5, reason: "Chegada durante a contagem", idempotencyKey: key() });
    const detail = await getCount(stock, countId);
    const lines = detail.lines.map((l) => ({
      id: l.id,
      countedQty: l.variantId === seed.variants.ipa30 ? l.referenceQty - 1 : l.referenceQty,
      justification: l.variantId === seed.variants.ipa30 ? "Barril avariado" : "",
    }));
    await recordCountLines(stock, countId, lines);
    await submitCount(stock, countId);
    const beforeIpa = await balanceOf(seed.variants.ipa30);
    await expect(approveCount(stock, countId)).resolves.toBeTruthy(); // estoque tem stock.approve
    const again = await Promise.allSettled([approveCount(admin, countId), approveCount(admin, countId)]);
    expect(again.every((r) => r.status === "fulfilled")).toBe(true);
    const afterIpa = await balanceOf(seed.variants.ipa30);
    expect(afterIpa.physical).toBe(beforeIpa.physical - 1);
  });
});

describe("Dois usuários disputando o mesmo equipamento", () => {
  it("apenas uma reserva vence; a outra recebe conflito claro", async () => {
    const mk = (ctx: Ctx, customerId: string) =>
      saveOrder(ctx, {
        customerId,
        orderDate: today,
        eventDate: addDays(today, 10),
        eventStart: "18:00",
        eventEnd: "23:00",
        deliveryDate: addDays(today, 10),
        pickupDate: addDays(today, 11),
        pickupTime: "10:00",
        items: [{ variantId: seed.variants.pilsen50, modality: "sale", quantity: 1 }],
        equipment: [{ equipmentId: seed.equipment["CH-03"], mode: "temporary" }],
      });
    const a = await mk(commercial, seed.customers.maria);
    const b = await mk(admin, seed.customers.joao);
    const res = await Promise.allSettled([confirmOrder(commercial, a.id, key()), confirmOrder(admin, b.id, key())]);
    const ok = res.filter((r) => r.status === "fulfilled");
    const fail = res.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(fail).toHaveLength(1);
    expect(fail[0].reason).toBeInstanceOf(ConflictError);
  });
});

describe("Edição/cancelamento com reserva, entrega ou pagamento", () => {
  it("cancelar confirmado libera reserva; cancelar expedido exige devolução e preserva pagamento", async () => {
    const base = await balanceOf(seed.variants.vinho30);
    const o = await saveOrder(admin, { customerId: seed.customers.bar, orderDate: today, items: [{ variantId: seed.variants.vinho30, modality: "sale", quantity: 2 }] });
    await confirmOrder(admin, o.id, key());
    expect((await balanceOf(seed.variants.vinho30)).reserved).toBe(base.reserved + 2);
    // Edição após confirmação recalcula a reserva pela diferença.
    const input = { id: o.id, customerId: seed.customers.bar, orderDate: today, items: [{ variantId: seed.variants.vinho30, modality: "sale" as const, quantity: 3 }] };
    await saveOrder(admin, input);
    expect((await balanceOf(seed.variants.vinho30)).reserved).toBe(base.reserved + 3);
    await expect(deleteDraft(admin, o.id)).rejects.toBeInstanceOf(ConflictError);
    await cancelOrder(admin, o.id, { reason: "Cliente desistiu" });
    const after = await balanceOf(seed.variants.vinho30);
    expect(after.reserved).toBe(base.reserved);
    expect(after.physical).toBe(base.physical);

    const o2 = await saveOrder(admin, { customerId: seed.customers.bar, orderDate: today, items: [{ variantId: seed.variants.vinho30, modality: "sale", quantity: 1 }] });
    await confirmOrder(admin, o2.id, key());
    await dispatchOrder(stock, o2.id, key());
    await registerPayment(finance, { orderId: o2.id, amountCents: 10000, method: "pix", accountId: seed.accounts.bank, receivedOn: today, idempotencyKey: key() });
    const detail = await getOrder(admin, o2.id);
    await saveOrder(admin, { id: o2.id, customerId: seed.customers.bar, orderDate: today, deliveryNotes: "Header editável", items: [{ id: detail.items[0].id, variantId: seed.variants.vinho30, modality: "sale", quantity: 1 }] });
    await expect(
      saveOrder(admin, { id: o2.id, customerId: seed.customers.bar, orderDate: today, items: [{ id: detail.items[0].id, variantId: seed.variants.vinho30, modality: "sale", quantity: 2 }] }),
    ).rejects.toBeInstanceOf(ValidationError);
    await cancelOrder(admin, o2.id, { reason: "Devolvido intacto", returns: [{ orderItemId: detail.items[0].id, returnedOk: 1, lost: 0 }] });
    expect((await balanceOf(seed.variants.vinho30)).physical).toBe(base.physical);
    const fin = await financeOf(o2.id);
    expect(fin.receivedCents).toBe(10000); // recebimento preservado: exige estorno explícito
    expect(fin.excessCents).toBe(10000);
  });
});

describe("Logística sem acesso a finanças nem a pedidos fora do escopo (API e RLS)", () => {
  it("API nega e RLS devolve zero linhas", async () => {
    await expect(registerPayment(logistics, { orderId: randomUUID(), amountCents: 1, method: "pix", accountId: seed.accounts.bank, receivedOn: today, idempotencyKey: key() })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(dashboard(logistics, { from: today, to: today })).rejects.toBeInstanceOf(ForbiddenError);
    const list = await listOrders(logistics, {});
    expect(list.rows.length).toBeGreaterThan(0);
    expect(list.sums).toBeNull();
    const own = await withUser(logistics.user.id, (tx) => tx.select({ id: orders.id, driverId: orders.driverId }).from(orders));
    expect(own.every((o) => o.driverId === logistics.user.id || o.driverId === null)).toBe(true);
    const otherOrders = await withUser(logistics2.user.id, (tx) => tx.select({ id: orders.id }).from(orders));
    const all = await owner((db) => db.select({ id: orders.id }).from(orders));
    expect(otherOrders.length).toBeLessThan(all.length);
    for (const t of [payments, paymentAllocations, charges, cashMovements, revenueEntries]) {
      const rows = await withUser(logistics.user.id, (tx) => tx.select().from(t));
      expect(rows).toHaveLength(0);
    }
    // Escrita direta também é negada pelo banco.
    await expect(withUser(logistics.user.id, (tx) => tx.update(customers).set({ notes: "hack" }).where(eq(customers.id, seed.customers.bar)).returning())).resolves.toHaveLength(0);
  });
});

describe("Rota com janelas incompatíveis e endereço incompleto", () => {
  it("aponta conflitos e endereço pendente", async () => {
    const day = addDays(today, 5);
    const far = { ...addr, lat: -23.0, lng: -47.5 };
    const mk = (a: typeof addr | Record<string, unknown>, ws: string, we: string) =>
      saveOrder(admin, {
        customerId: seed.customers.restaurant,
        orderDate: today,
        deliveryDate: day,
        deliveryWindowStart: ws,
        deliveryWindowEnd: we,
        deliveryAddress: a,
        driverId: seed.users.logistics2,
        items: [{ variantId: seed.variants.pilsen20, modality: "sale", quantity: 1 }],
      }).then((o) => confirmOrder(admin, o.id, key()));
    await mk(addr, "08:00", "08:15");
    await mk(far, "08:00", "08:20");
    await mk({ street: "", city: "São Paulo" }, "", "");
    await optimizeRoute(admin, day, seed.users.logistics2, "07:30");
    const r = await getRoute(admin, day, seed.users.logistics2);
    expect(r.pendingAddress.length).toBe(1);
    expect(r.conflicts.length).toBeGreaterThan(0);
    await expect(getRoute(logistics, day, seed.users.logistics2)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("Totais batem entre lista, dashboard e relatório", () => {
  it("mesma base de datas e status", async () => {
    const p = { from: addDays(today, -30), to: today };
    const list = await listOrders(admin, { from: p.from, to: p.to, status: "valid", pageSize: 200 });
    const dash = await dashboard(admin, p);
    const rep = await salesReport(admin, { ...p, groupBy: "customer" });
    const repTotal = (rep as { valueCents: number }[]).reduce((a, r) => a + r.valueCents, 0);
    expect(list.sums!.due).toBe(dash.sales.valueCents);
    expect(repTotal).toBe(dash.sales.valueCents);
    expect(list.total).toBe(dash.sales.count);
  });
});
