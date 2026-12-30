/**
 * Regras dos módulos de apoio: relatórios com colunas restritas por perfil,
 * exportação segura, upload validado, finanças, preços em massa e guardas de permissão.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { todayISO } from "@/domain/dates";
import { getPool } from "@/server/db/client";
import { ForbiddenError, ValidationError } from "@/server/errors";
import { runReport } from "@/server/reports/registry";
import { toCsv } from "@/server/reports/render";
import { resetDatabase, seedBase, type SeedResult } from "@/server/seed";
import { ctxFor, seedDemoOrders } from "@/server/seed-demo";
import type { Ctx } from "@/server/context";
import { endCustomerPrice, listCustomerPrices, setCustomerPrices } from "@/server/services/customers";
import { accountBalances, cashFlow, createTransfer, receivables, revenueAndCogs } from "@/server/services/finance";
import { customerOptions, getCustomer360, saveCustomer } from "@/server/services/customers";
import { dashboard } from "@/server/services/metrics";
import { listProducts } from "@/server/services/products";
import { updateSettings, validateLogoDataUrl, getSettings } from "@/server/services/settings";
import { setUserStatus } from "@/server/services/users";

let seed: SeedResult;
let admin: Ctx, commercial: Ctx, finance: Ctx, stock: Ctx, logistics: Ctx;

beforeAll(async () => {
  const url = process.env.MIGRATION_DATABASE_URL!;
  expect(url).toContain("diskchopp_test");
  await resetDatabase(url);
  seed = await seedBase(url);
  await seedDemoOrders(seed);
  [admin, commercial, finance, stock, logistics] = await Promise.all(["admin", "commercial", "finance", "stock", "logistics"].map((k) => ctxFor(seed.users[k])));
});

afterAll(async () => {
  await getPool().end();
});

describe("Busca de clientes", () => {
  it("ignora acentos e maiúsculas, aceita palavras soltas, razão social e telefone", async () => {
    const addr = { street: "Rua Teste", number: "1", district: "Centro", city: "Cidade Exemplo", state: "SP" };
    await saveCustomer(admin, { kind: "fixed", personType: "pj", name: "Bar do Gaúcho Exemplo", legalName: "COMERCIO FICTICIO DE BEBIDAS LTDA", phone: "18 99999-1234", address: addr });
    const names = async (q: string) => (await customerOptions(admin, q)).map((c) => c.name);
    expect(await names("gaucho")).toContain("Bar do Gaúcho Exemplo");
    expect(await names("GAÚCHO bar")).toContain("Bar do Gaúcho Exemplo");
    expect(await names("ficticio bebidas")).toContain("Bar do Gaúcho Exemplo");
    expect(await names("99999-1234")).toContain("Bar do Gaúcho Exemplo");
    expect(await names("gaucho inexistente")).not.toContain("Bar do Gaúcho Exemplo");
  });
});

describe("Relatórios e exportações", () => {
  it("remove colunas restritas (valor patrimonial/custo) para perfis sem permissão", async () => {
    const full = await runReport(admin, "equipamentos", {}, "view");
    expect(full.columns.map((c) => c.key)).toContain("internalValueCents");
    const restricted = await runReport(stock, "equipamentos", {}, "view");
    expect(restricted.columns.map((c) => c.key)).not.toContain("internalValueCents");
    for (const r of restricted.rows) expect(r).not.toHaveProperty("internalValueCents");
  });

  it("exige permissão de exportação separada da leitura", async () => {
    await expect(runReport(commercial, "vendas", {}, "export")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(runReport(logistics, "vendas", {}, "view")).rejects.toBeInstanceOf(ForbiddenError);
    const ok = await runReport(finance, "receber", { status: "all" }, "export");
    expect(ok.columns.length).toBeGreaterThan(3);
  });

  it("neutraliza injeção de fórmula no CSV e usa separador pt-BR", () => {
    const csv = toCsv({ title: "t", basis: "b", columns: [{ key: "a", label: "Nome" }, { key: "v", label: "Valor", kind: "money" }], rows: [{ a: "=HYPERLINK(\"x\")", v: 123456 }, { a: "@SUM(1;2)", v: -500 }] });
    const lines = csv.replace("﻿", "").trim().split("\r\n");
    expect(lines[0]).toBe("Nome;Valor");
    expect(lines[1].startsWith('"\'=HYPERLINK')).toBe(true);
    expect(lines[1].endsWith(";1234,56")).toBe(true);
    expect(lines[2].startsWith("\"'@SUM")).toBe(true);
    expect(lines[2].endsWith(";'-5,00")).toBe(true);
  });

  it("relatório de vendas e Dashboard usam a mesma base", async () => {
    const from = `${todayISO().slice(0, 8)}01`;
    const to = todayISO();
    const d = await dashboard(admin, { from, to });
    const r = await runReport(admin, "vendas", { from, to, group: "kind" }, "view");
    const sum = r.rows.reduce((a, x) => a + Number(x.valueCents), 0);
    expect(sum).toBe(d.sales.valueCents);
    const rc = await revenueAndCogs(admin, { from, to });
    expect(rc.revenueCents).toBe(d.finance!.revenueCents);
    expect(rc.cogsCents).toBe(d.finance!.cogsCents);
  });
});

describe("Upload de logotipo", () => {
  it("rejeita conteúdo que não corresponde à assinatura de PNG", () => {
    const fake = `data:image/png;base64,${Buffer.from("<svg onload=alert(1)>").toString("base64")}`;
    expect(() => validateLogoDataUrl(fake)).toThrow(ValidationError);
    expect(() => validateLogoDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toThrow(ValidationError);
  });
  it("aceita PNG real e recusa acima do limite", () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
    expect(validateLogoDataUrl(`data:image/png;base64,${png.toString("base64")}`)).toContain("image/png");
    const big = Buffer.concat([png, Buffer.alloc(310 * 1024)]);
    expect(() => validateLogoDataUrl(`data:image/png;base64,${big.toString("base64")}`)).toThrow(/300 KB/);
  });
});

describe("Finanças", () => {
  it("regressão: subconsultas correlacionadas usam a coluna externa (pago/aberto/saldo)", async () => {
    const all = await receivables(finance, { status: "all" });
    expect(all.paidCents).toBeGreaterThan(0); // pedido demo do Bar recebeu R$ 300,00
    const open = await receivables(finance, { status: "open" });
    const d = await dashboard(finance, { from: "2000-01-01", to: "2100-12-31" });
    expect(open.openCents).toBe(d.finance!.receivableCents);
    const bar = await getCustomer360(finance, seed.customers.bar);
    expect(bar.metrics.receivableCents).toBe(all.rows.filter((r) => r.customerId === seed.customers.bar).reduce((a, r) => a + r.openCents, 0));
    const balances = await accountBalances(finance);
    expect(balances.reduce((a, b) => a + b.balanceCents - b.openingBalanceCents, 0)).toBeGreaterThan(0);
  });

  it("transferência move saldo sem alterar entradas/saídas operacionais e é idempotente", async () => {
    const before = await accountBalances(finance);
    const flowBefore = await cashFlow(finance, {});
    const key = `tr-${Date.now()}`;
    const input = { fromAccountId: seed.accounts.cash, toAccountId: seed.accounts.bank, amountCents: 5000, occurredOn: todayISO(), description: "Depósito", idempotencyKey: key };
    await createTransfer(finance, input);
    await createTransfer(finance, input); // repetição não duplica
    const after = await accountBalances(finance);
    const bal = (list: typeof before, id: string) => list.find((a) => a.id === id)!.balanceCents;
    expect(bal(after, seed.accounts.cash)).toBe(bal(before, seed.accounts.cash) - 5000);
    expect(bal(after, seed.accounts.bank)).toBe(bal(before, seed.accounts.bank) + 5000);
    const flowAfter = await cashFlow(finance, {});
    expect(flowAfter.inflowCents).toBe(flowBefore.inflowCents);
    expect(flowAfter.outflowCents).toBe(flowBefore.outflowCents);
    await expect(createTransfer(finance, { ...input, toAccountId: seed.accounts.cash, idempotencyKey: `${key}-2` })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("Preços negociados em massa", () => {
  it("encerra a regra vigente e mantém histórico; exige permissão", async () => {
    await setCustomerPrices(admin, { customerId: seed.customers.restaurant, productId: seed.products.ipa, liters: [30, 50], priceE4: 150000, kind: "product", reason: "Negociação" });
    await setCustomerPrices(admin, { customerId: seed.customers.restaurant, productId: seed.products.ipa, liters: [30], priceE4: 145000, kind: "product", reason: "Ajuste 30 L" });
    const prices = await listCustomerPrices(admin, seed.customers.restaurant);
    const ipa30 = prices.filter((p) => p.productId === seed.products.ipa && p.liters === 30);
    expect(ipa30.filter((p) => !p.validTo).map((p) => p.priceE4)).toEqual([145000]);
    expect(ipa30.filter((p) => p.validTo)).toHaveLength(1);
    const active50 = prices.find((p) => p.liters === 50 && p.productId === seed.products.ipa && !p.validTo)!;
    await expect(endCustomerPrice(admin, active50.id, "")).rejects.toBeInstanceOf(ValidationError);
    await endCustomerPrice(admin, active50.id, "Fim do contrato");
    await expect(setCustomerPrices(stock, { customerId: seed.customers.restaurant, productId: seed.products.ipa, liters: [30], priceE4: 1, kind: "product", reason: "x" })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("Guardas de permissão e privacidade", () => {
  it("custo dos produtos não chega a perfis sem permissão", async () => {
    const p = await listProducts(stock);
    expect(p.flatMap((x) => x.variants).every((v) => v.costPerLiterE4 === null)).toBe(true);
    const a = await listProducts(admin);
    expect(a.flatMap((x) => x.variants).every((v) => typeof v.costPerLiterE4 === "number")).toBe(true);
    await expect(listProducts(logistics)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("configurações só por quem pode editar; administrador não se desativa", async () => {
    const s = await getSettings(admin);
    await expect(updateSettings(logistics, s)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setUserStatus(admin, admin.user.id, false, "teste")).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("Cliente: endereço e responsável", () => {
  const vazio = { street: "", number: "", complement: "", district: "", city: "", state: "", zip: "" };
  it("empresa guarda o responsável e o endereço dele; pessoa física não tem responsável", async () => {
    const responsible = { name: "Fulano Responsável", document: "529.982.247-25", phone: "(18) 99999-0000", email: "", address: { ...vazio, street: "Rua do Sócio", number: "10", city: "Araçatuba", state: "SP" } };
    const id = (await saveCustomer(admin, { kind: "event", personType: "pj", name: "Empresa Teste Responsável", responsible })) as string;
    const pj = (await getCustomer360(admin, id))!.customer;
    expect(pj.responsible).toMatchObject({ name: "Fulano Responsável", document: "52998224725", phone: "18999990000", address: { street: "Rua do Sócio", number: "10" } });

    await saveCustomer(admin, { id, kind: "event", personType: "pf", name: "Empresa Teste Responsável", responsible });
    expect((await getCustomer360(admin, id))!.customer.responsible).toEqual({});

    await expect(saveCustomer(admin, { kind: "event", personType: "pj", name: "Empresa CPF errado", responsible: { ...responsible, document: "111.111.111-12" } })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("Lista de pedidos: marcar pago / em aberto", () => {
  it("marca o saldo como pago e depois volta para em aberto", async () => {
    const { markOrderOpen, markOrderPaid, orderPayments } = await import("@/server/services/payments");
    const { listOrders } = await import("@/server/services/orders");
    const res = await listOrders(admin, { pageSize: 100 } as never);
    const o = res.rows.find((r) => r.status !== "draft" && r.status !== "cancelled" && (r.chargedCents ?? 0) > (r.paidCents ?? 0));
    expect(o).toBeTruthy();
    await markOrderPaid(admin, { orderId: o!.id, idempotencyKey: "marcar-pago-teste-1" });
    await markOrderPaid(admin, { orderId: o!.id, idempotencyKey: "marcar-pago-teste-1" });
    let fin = await orderPayments(admin, o!.id);
    expect(fin.openCents).toBe(0);
    expect(fin.status).toBe("paid");
    await markOrderOpen(admin, { orderId: o!.id });
    fin = await orderPayments(admin, o!.id);
    expect(fin.paidCents).toBe(0);
    expect(fin.status).not.toBe("paid");
  });
});
