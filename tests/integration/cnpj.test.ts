/**
 * Consulta de CNPJ ponta a ponta no servidor (banco real de teste, provedor simulado):
 * cadastro interno primeiro, reaproveitamento de cliente sem perder preço negociado,
 * atualização cadastral sem tocar dados operacionais, histórico preservado,
 * autorização no servidor, limites, deduplicação e erros.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getPool, withUser, type Tx } from "@/server/db/client";
import { cnpjLookups, customerPrices, customers, orders } from "@/server/db/schema";
import { ForbiddenError, ValidationError } from "@/server/errors";
import { resetDatabase, seedBase, type SeedResult } from "@/server/seed";
import { ctxFor, seedDemoOrders } from "@/server/seed-demo";
import type { Ctx } from "@/server/context";
import { MOCK_CNPJ, type ProviderConfig } from "@/server/cnpj/provider";
import { withCnpjCheckDigits } from "@/domain/tax-id";
import { cnpjCredit, lookupCnpj, type LookupOutcome } from "@/server/services/cnpj";
import { saveCustomer, updateCustomerRegistry } from "@/server/services/customers";
import { getOrder } from "@/server/services/orders";
import { quoteForForm } from "@/server/services/products";
import { getSettings, updateSettings } from "@/server/services/settings";
import { renderOrderPdf } from "@/server/pdf/order-pdf";
import { runReport } from "@/server/reports/registry";

let seed: SeedResult;
let admin: Ctx, commercial: Ctx, finance: Ctx, logistics: Ctx;
const mock: ProviderConfig = { mode: "mock", apiKey: null, maxAgeDays: 30, maxStaleDays: 365, timeoutMs: 1000, fallbackPublic: false };

// A aplicação não pode apagar o registro de consultas; o teste limpa com a conexão de migração.
async function clearLookups() {
  const { Client } = await import("pg");
  const c = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await c.connect();
  await c.query("delete from app.cnpj_lookups");
  await c.end();
}
/** Leituras/ajustes do teste no contexto do administrador (RLS ativo). */
const db = <T,>(fn: (tx: Tx) => Promise<T>) => withUser(seed.users.admin, fn);
function asResult(o: LookupOutcome) {
  if (o.kind !== "result") throw new Error(`esperava resultado, veio ${o.kind}: ${JSON.stringify(o)}`);
  return o;
}

beforeAll(async () => {
  const url = process.env.MIGRATION_DATABASE_URL!;
  expect(url).toContain("diskchopp_test");
  await resetDatabase(url);
  seed = await seedBase(url);
  await seedDemoOrders(seed);
  [admin, commercial, finance, logistics] = await Promise.all(["admin", "commercial", "finance", "logistics"].map((k) => ctxFor(seed.users[k])));
});

beforeEach(clearLookups);

afterAll(async () => {
  await getPool().end();
});

describe("Cadastro rápido em Pedidos: cadastro interno primeiro", () => {
  it("CNPJ já cadastrado: oferece o cliente existente sem chamar a fonte externa", async () => {
    const r = await lookupCnpj(commercial, { taxId: "11.222.333/0001-81" }, { cfg: mock });
    expect(r.kind).toBe("existing");
    if (r.kind !== "existing") return;
    expect(r.customers[0].id).toBe(seed.customers.bar);
    expect(r.canUpdate).toBe(true);
    const rows = await db((tx) => tx.select().from(cnpjLookups));
    expect(rows).toHaveLength(0); // nenhum débito
  });

  it("usar o cliente cadastrado preserva o preço negociado", async () => {
    const q = await quoteForForm(commercial, seed.customers.bar, "fixed", [{ variantId: seed.variants.pilsen30, modality: "sale" }]);
    expect(q[0].result).toMatchObject({ perLiterE4: 100000 });
  });

  it("CNPJ novo: consulta, cria com endereço cadastral e não toca o endereço de entrega", async () => {
    const r = asResult(await lookupCnpj(commercial, { taxId: MOCK_CNPJ.branch.toLowerCase() }, { cfg: mock }));
    expect(r.data.head).toBe(false);
    expect(r.reused).toBe(false);
    const id = await saveCustomer(
      commercial,
      { kind: "event", personType: "pj", name: "Filial Fictícia", legalName: r.data.name ?? "", document: MOCK_CNPJ.branch, registryLookupId: r.lookupId, applyRegisteredAddress: true },
      { quick: true },
    );
    const [c] = await db((tx) => tx.select().from(customers).where(eq(customers.id, id)));
    expect(c.document).toBe(MOCK_CNPJ.branch);
    expect(c.registry).toMatchObject({ source: "cnpja", verification: "found", head: false, lookupId: r.lookupId });
    expect(c.registeredAddress).toMatchObject({ city: "Rio de Janeiro", state: "RJ" });
    expect(c.address).toEqual({ street: "", number: "", complement: "", district: "", city: "", state: "", zip: "" });
  });

  it("CNPJ alfanumérico colado em minúsculas é normalizado e salvo", async () => {
    const r = asResult(await lookupCnpj(admin, { taxId: "12.abc.345/01de-35" }, { cfg: mock }));
    const id = await saveCustomer(admin, { kind: "fixed", personType: "pj", name: "Alfa Fictícia", document: "12.abc.345/01de-35", registryLookupId: r.lookupId });
    const [c] = await db((tx) => tx.select().from(customers).where(eq(customers.id, id)));
    expect(c.document).toBe("12ABC34501DE35");
  });

  it("entrada manual: CNPJ válido sem consulta fica 'validado pelo dígito'; inválido é recusado", async () => {
    const doc = "22.334.445/0001-34";
    const id = await saveCustomer(commercial, { kind: "event", personType: "pj", name: "Manual Fictício", document: withCnpjCheckDigits("455555550001") }, { quick: true });
    // Documento sem dígito correto é recusado com erro no campo.
    const bad = await saveCustomer(commercial, { kind: "event", personType: "pj", name: "Ruim", document: doc }, { quick: true }).catch((e) => e);
    expect(bad).toBeInstanceOf(ValidationError);
    expect((bad as ValidationError).fieldErrors?.document).toMatch(/inválido/);
    const [c] = await db((tx) => tx.select().from(customers).where(eq(customers.id, id)));
    expect(c.registry).toEqual({ source: "manual", verification: "check_digit" });
  });

  it("CPF segue o fluxo manual (sem consulta) e preserva zeros à esquerda", async () => {
    const id = await saveCustomer(commercial, { kind: "event", personType: "pf", name: "Pessoa Fictícia", document: "012.345.678-90" }, { quick: true });
    const [c] = await db((tx) => tx.select().from(customers).where(eq(customers.id, id)));
    expect(c.document).toBe("01234567890");
    expect(c.registry).toBeNull();
    await expect(lookupCnpj(commercial, { taxId: "012.345.678-90" }, { cfg: mock })).rejects.toBeInstanceOf(ValidationError);
  });

  it("consulta de outro CNPJ não pode ser usada para salvar (troca de CNPJ após a consulta)", async () => {
    const r = asResult(await lookupCnpj(commercial, { taxId: MOCK_CNPJ.partial }, { cfg: mock }));
    await expect(saveCustomer(commercial, { kind: "event", personType: "pj", name: "X", document: MOCK_CNPJ.inactive, registryLookupId: r.lookupId }, { quick: true })).rejects.toBeInstanceOf(ValidationError);
  });

  it("consulta de outro usuário não pode ser reutilizada", async () => {
    const r = asResult(await lookupCnpj(admin, { taxId: MOCK_CNPJ.inactive }, { cfg: mock }));
    await expect(saveCustomer(commercial, { kind: "event", personType: "pj", name: "Yy", document: MOCK_CNPJ.inactive, registryLookupId: r.lookupId }, { quick: true })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("Atualização cadastral de cliente existente", () => {
  it("comparativo aplicado só nos campos escolhidos; nulos não apagam; dados operacionais e histórico intactos", async () => {
    const [before] = await db((tx) => tx.select().from(customers).where(eq(customers.id, seed.customers.bar)));
    const pricesBefore = await db((tx) => tx.select().from(customerPrices).where(eq(customerPrices.customerId, seed.customers.bar)));
    const [order] = await db((tx) => tx.select().from(orders).where(eq(orders.customerId, seed.customers.bar)).limit(1));
    expect(order.customerSnapshot).toMatchObject({ legalName: "Bar do Zé Ltda" });

    const r = asResult(await lookupCnpj(commercial, { taxId: MOCK_CNPJ.head, skipInternal: true }, { cfg: mock }));
    await updateCustomerRegistry(commercial, { customerId: seed.customers.bar, lookupId: r.lookupId, fields: { legalName: r.data.name! }, applyRegisteredAddress: true });
    const [after] = await db((tx) => tx.select().from(customers).where(eq(customers.id, seed.customers.bar)));
    expect(after.legalName).toBe(r.data.name);
    expect(after.name).toBe(before.name); // fantasia não escolhida
    expect(after.phone).toBe(before.phone);
    expect(after.address).toEqual(before.address); // entrega diferente preservada
    expect(after.contacts).toEqual(before.contacts);
    expect(after.paymentTerms).toBe(before.paymentTerms);
    expect(after.notes).toBe(before.notes);
    expect(after.registeredAddress).toMatchObject({ street: "Rua Exemplo", city: "São Paulo" });
    const pricesAfter = await db((tx) => tx.select().from(customerPrices).where(eq(customerPrices.customerId, seed.customers.bar)));
    expect(pricesAfter).toEqual(pricesBefore);

    // Pedido confirmado e PDF continuam com os dados da confirmação.
    const view = await getOrder(admin, order.id);
    expect(view.customer).toMatchObject({ legalName: "Bar do Zé Ltda", fromSnapshot: true });

    // Consulta parcial (campos nulos) não apaga o endereço cadastral já existente.
    await db((tx) => tx.update(customers).set({ document: MOCK_CNPJ.partial }).where(eq(customers.id, seed.customers.bar)));
    const p = asResult(await lookupCnpj(commercial, { taxId: MOCK_CNPJ.partial, skipInternal: true }, { cfg: mock }));
    await updateCustomerRegistry(commercial, { customerId: seed.customers.bar, lookupId: p.lookupId, fields: {}, applyRegisteredAddress: true, useAsDelivery: true });
    const [after2] = await db((tx) => tx.select().from(customers).where(eq(customers.id, seed.customers.bar)));
    expect(after2.registeredAddress).toMatchObject({ street: "Rua Exemplo", city: "São Paulo" });
    expect(after2.address).toMatchObject({ street: (before.address as { street: string }).street });
    await db((tx) => tx.update(customers).set({ document: before.document }).where(eq(customers.id, seed.customers.bar)));
  });

  it("'usar também como entrega' é explícito", async () => {
    const id = await saveCustomer(admin, { kind: "fixed", personType: "pj", name: "Entrega Fictícia", document: MOCK_CNPJ.stale, address: { street: "Rua Operacional", number: "5" } });
    const r = asResult(await lookupCnpj(admin, { taxId: MOCK_CNPJ.stale, excludeCustomerId: id }, { cfg: mock }));
    expect(r.data.stale).toBe(true);
    await updateCustomerRegistry(admin, { customerId: id, lookupId: r.lookupId, useAsDelivery: true });
    const [c] = await db((tx) => tx.select().from(customers).where(eq(customers.id, id)));
    expect(c.address).toMatchObject({ street: "Rua Exemplo", number: "100" });
    expect(c.registry).toMatchObject({ stale: true });
  });

  it("situação diferente de ativa: sinaliza revisão sem bloquear", async () => {
    const r = asResult(await lookupCnpj(commercial, { taxId: MOCK_CNPJ.inactive }, { cfg: mock }));
    expect(r.needsReview).toBe(true);
    const id = await saveCustomer(commercial, { kind: "event", personType: "pj", name: "Baixada Fictícia", document: MOCK_CNPJ.inactive, registryLookupId: r.lookupId }, { quick: true });
    const [c] = await db((tx) => tx.select().from(customers).where(eq(customers.id, id)));
    expect(c.registry).toMatchObject({ needsReview: true, status: { text: "Baixada" } });
  });
});

describe("Autorização no servidor", () => {
  it("usuário sem permissão não consulta (mesmo chamando a ação direto)", async () => {
    await expect(lookupCnpj(logistics, { taxId: MOCK_CNPJ.head }, { cfg: mock })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(lookupCnpj(finance, { taxId: MOCK_CNPJ.branch }, { cfg: mock })).rejects.toBeInstanceOf(ForbiddenError);
  });
  it("consultas com custo (fiscal/online) exigem autorização própria", async () => {
    await expect(lookupCnpj(commercial, { taxId: MOCK_CNPJ.branch, purpose: "fiscal" }, { cfg: mock })).rejects.toBeInstanceOf(ForbiddenError);
    const r = asResult(await lookupCnpj(admin, { taxId: MOCK_CNPJ.branch, purpose: "fiscal", skipInternal: true }, { cfg: mock }));
    expect(r.data.fiscal?.registrations.length).toBe(2);
  });
  it("atualizar cadastro existente exige customers.edit; saldo de créditos só administrador", async () => {
    await expect(updateCustomerRegistry(logistics, { customerId: seed.customers.bar, lookupId: crypto.randomUUID() })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(cnpjCredit(commercial, { cfg: mock })).rejects.toBeInstanceOf(ForbiddenError);
    expect(await cnpjCredit(admin, { cfg: mock })).toMatchObject({ total: 1000 });
  });
  it("Configurações: só quem edita a empresa consulta e aplica", async () => {
    await expect(lookupCnpj(commercial, { taxId: MOCK_CNPJ.head, context: "settings" }, { cfg: mock })).rejects.toBeInstanceOf(ForbiddenError);
    const r = asResult(await lookupCnpj(admin, { taxId: MOCK_CNPJ.head, context: "settings" }, { cfg: mock }));
    const s = await getSettings(admin);
    await updateSettings(admin, {
      ...s,
      document: MOCK_CNPJ.head,
      registryLookupId: r.lookupId,
      minMarginBps: s.minMarginBps,
      logoData: undefined,
    } as never);
    const s2 = await getSettings(admin);
    expect(s2.document).toBe(MOCK_CNPJ.head);
    expect(s2.registry).toMatchObject({ verification: "found" });
    expect(s2.legalName).toBe(s.legalName); // nada aplicado automaticamente
  });
});

describe("Modos, erros, limites e deduplicação", () => {
  const office = (taxId: string) => ({ taxId, updated: new Date().toISOString(), company: { name: "EMPRESA FICTÍCIA" }, status: { id: 2, text: "Ativa" }, head: true });

  it("modo desativado: erro controlado, entrada manual permitida", async () => {
    const r = await lookupCnpj(admin, { taxId: MOCK_CNPJ.head, skipInternal: true }, { cfg: { ...mock, mode: "disabled" } });
    expect(r).toMatchObject({ kind: "error", code: "disabled", manualAllowed: true });
  });

  it("modos comercial e público com respostas simuladas", async () => {
    const f = vi.fn(async (u: string) => new Response(JSON.stringify(office(MOCK_CNPJ.alnum)), { status: 200, headers: { "cnpja-request-cost": u.includes("api.") ? "1" : "0" } }));
    const c = asResult(await lookupCnpj(admin, { taxId: MOCK_CNPJ.alnum, skipInternal: true }, { cfg: { ...mock, mode: "commercial", apiKey: "k" }, fetch: f }));
    expect(c).toMatchObject({ mode: "commercial", cost: 1 });
    const p = asResult(await lookupCnpj(admin, { taxId: MOCK_CNPJ.alnum, skipInternal: true }, { cfg: { ...mock, mode: "public" }, fetch: f }));
    expect(p.mode).toBe("public");
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("404, 429 (crédito e limite com Retry-After), 503: mensagens próprias e sem nova tentativa automática", async () => {
    const run = (t: string) => lookupCnpj(admin, { taxId: t, skipInternal: true }, { cfg: mock });
    expect(await run(MOCK_CNPJ.notFound)).toMatchObject({ kind: "error", code: "not_found" });
    expect(await run(MOCK_CNPJ.credits)).toMatchObject({ kind: "error", code: "credits", retryAfterSec: null });
    const rl = await run(MOCK_CNPJ.rateLimit);
    expect(rl).toMatchObject({ kind: "error", code: "rate_limit", retryAfterSec: 30 });
    expect((rl as { message: string }).message).toContain("30 s");
    expect(await run(MOCK_CNPJ.unavailable)).toMatchObject({ kind: "error", code: "unavailable" });
  });

  it("consultas simultâneas do mesmo CNPJ geram uma única chamada; repetição reaproveita sem débito", async () => {
    let calls = 0;
    const f = vi.fn(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 50));
      return new Response(JSON.stringify(office(MOCK_CNPJ.head)), { status: 200 });
    });
    const cfg = { ...mock, mode: "commercial" as const, apiKey: "k" };
    const [a, b] = await Promise.all([
      lookupCnpj(admin, { taxId: MOCK_CNPJ.head, skipInternal: true }, { cfg, fetch: f }),
      lookupCnpj(admin, { taxId: MOCK_CNPJ.head, skipInternal: true }, { cfg, fetch: f }),
    ]);
    expect(calls).toBe(1);
    expect(a.kind).toBe("result");
    expect(b.kind).toBe("result");
    const again = asResult(await lookupCnpj(admin, { taxId: MOCK_CNPJ.head, skipInternal: true }, { cfg, fetch: f }));
    expect(again.reused).toBe(true);
    expect(calls).toBe(1);
    // Atualização online sempre consulta (débito explícito).
    await lookupCnpj(admin, { taxId: MOCK_CNPJ.head, purpose: "online", skipInternal: true }, { cfg, fetch: f });
    expect(calls).toBe(2);
  });

  it("limite por usuário e operação", async () => {
    let last: LookupOutcome | null = null;
    for (let i = 0; i < 13; i++) last = await lookupCnpj(commercial, { taxId: MOCK_CNPJ.notFound }, { cfg: mock });
    expect(last).toMatchObject({ kind: "error", code: "too_many" });
  });
});

describe("Exibição sem consulta externa", () => {
  it("PDFs, pedidos antigos e relatórios não chamam a fonte externa", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const [order] = await db((tx) => tx.select().from(orders).where(eq(orders.customerId, seed.customers.bar)).limit(1));
    const pdf = await renderOrderPdf(admin, order.id);
    expect(pdf).toBeTruthy();
    await getOrder(admin, order.id);
    await runReport(admin, "vendas", {}, "view");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
