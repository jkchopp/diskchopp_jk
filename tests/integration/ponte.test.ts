/**
 * Ponte financeira (docs/ponte-financeira.md): assinatura, envio com fila e novas tentativas,
 * recebimento de baixas sem duplicar, sem eco, cancelamento e vínculo de clientes.
 * O "JK GESTÃO" aqui é simulado: um fetch falso que guarda o que recebeu.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getPool, withSystem } from "@/server/db/client";
import { ponteDestino } from "@/server/db/schema";
import { resetDatabase, seedBase, type SeedResult } from "@/server/seed";
import { ctxFor, seedDemoOrders } from "@/server/seed-demo";
import type { Ctx } from "@/server/context";
import { receivables } from "@/server/services/finance";
import { cancelOrder } from "@/server/services/orders";
import { ponteStatus, ponteVincularCliente } from "@/server/ponte/admin";
import { enviarHistorico, enviarPara, titulosAlterados } from "@/server/ponte/enviar";
import { assinar, verificar, type Evento } from "@/server/ponte/protocol";
import { receberLote } from "@/server/ponte/receber";

const SEGREDO = "segredo-de-teste-ponte-0123456789";
let seed: SeedResult;
let admin: Ctx;

type Recebido = { headers: Record<string, string>; corpo: string; eventos: Evento[] };
let recebidos: Recebido[] = [];
let foraDoAr = false;

function fetchFalso() {
  return vi.fn(async (url: string | URL, init?: RequestInit) => {
    if (foraDoAr) throw new TypeError("fetch failed");
    const u = String(url);
    if (u.endsWith("/api/ponte/v1/eventos")) {
      const corpo = String(init?.body ?? "");
      const headers = init?.headers as Record<string, string>;
      // O lado de lá confere a assinatura com o segredo do par.
      expect(headers["x-ponte-assinatura"]).toBe(assinar(SEGREDO, headers["x-ponte-timestamp"], corpo));
      expect(headers["x-ponte-origem"]).toBe("diskchopp");
      const eventos = (JSON.parse(corpo) as { eventos: Evento[] }).eventos;
      recebidos.push({ headers, corpo, eventos });
      return new Response(JSON.stringify({ resultados: eventos.map((e) => ({ id: e.id, resultado: "ok" })) }), { status: 200 });
    }
    if (u.includes("/api/ponte/v1/titulos")) return new Response(JSON.stringify({ titulos: [], proximo_cursor: null }), { status: 200 });
    return new Response("{}", { status: 404 });
  });
}

const todos = () => recebidos.flatMap((r) => r.eventos);
const ev = (id: string, tipo: string, dados: unknown) => ({ id, tipo, origem: "jkgestao", ocorrido_em: new Date().toISOString(), dados });

beforeAll(async () => {
  process.env.PONTE_URL_JKGESTAO = "https://gestao.teste.invalid";
  process.env.PONTE_SEGREDO_JKGESTAO = SEGREDO;
  const url = process.env.MIGRATION_DATABASE_URL!;
  expect(url).toContain("diskchopp_test");
  await resetDatabase(url);
  seed = await seedBase(url);
  await seedDemoOrders(seed);
  admin = await ctxFor(seed.users.admin);
  vi.stubGlobal("fetch", fetchFalso());
});

afterAll(async () => {
  vi.unstubAllGlobals();
  delete process.env.PONTE_URL_JKGESTAO;
  delete process.env.PONTE_SEGREDO_JKGESTAO;
  await getPool().end();
});

describe("Assinatura", () => {
  it("aceita assinatura certa e recusa errada, de outro sistema ou vencida", () => {
    const corpo = '{"eventos":[]}';
    const ts = String(Math.floor(Date.now() / 1000));
    expect(verificar({ origem: "jkgestao", timestamp: ts, assinatura: assinar(SEGREDO, ts, corpo) }, corpo).ok).toBe(true);
    expect(verificar({ origem: "jkgestao", timestamp: ts, assinatura: assinar("outro-segredo-qualquer-123", ts, corpo) }, corpo).ok).toBe(false);
    expect(verificar({ origem: "jkgestao", timestamp: ts, assinatura: assinar(SEGREDO, ts, corpo) }, corpo + " ").ok).toBe(false);
    expect(verificar({ origem: "intruso", timestamp: ts, assinatura: assinar(SEGREDO, ts, corpo) }, corpo).ok).toBe(false);
    const velho = String(Math.floor(Date.now() / 1000) - 600);
    expect(verificar({ origem: "jkgestao", timestamp: velho, assinatura: assinar(SEGREDO, velho, corpo) }, corpo).ok).toBe(false);
    // Parceiro sem segredo configurado nunca é aceito.
    expect(verificar({ origem: "multiempresas", timestamp: ts, assinatura: assinar(SEGREDO, ts, corpo) }, corpo).ok).toBe(false);
  });
});

describe("Envio", () => {
  it("envia histórico: clientes, títulos e pagamentos, sem itens do pedido", async () => {
    expect(await enviarHistorico()).toBeGreaterThan(0);
    const r = await enviarPara("jkgestao", true);
    expect(r.erro).toBeUndefined();
    const tipos = new Set(todos().map((e) => e.tipo));
    expect(tipos.has("cliente.upsert")).toBe(true);
    expect(tipos.has("titulo.upsert")).toBe(true);
    const t = todos().find((e) => e.tipo === "titulo.upsert")!.dados as Record<string, unknown>;
    expect(t.ref).toMatch(/^diskchopp:tit:/);
    expect(t).toHaveProperty("valor_total");
    expect(t).toHaveProperty("valor_aberto");
    expect(t).not.toHaveProperty("items");
    expect(JSON.stringify(todos())).not.toMatch(/order_items|variant|litros/i);
    // Clientes antes de títulos; títulos antes de pagamentos.
    const ordem = todos().map((e) => e.tipo);
    expect(ordem.indexOf("cliente.upsert")).toBeLessThan(ordem.indexOf("titulo.upsert"));
  });

  it("fora do ar: guarda na fila, agenda nova tentativa e entrega quando volta", async () => {
    const { rows } = await receivables(admin, { status: "open" });
    const orderId = rows.find((r) => r.orderId)!.orderId!;
    await withSystem((tx) => tx.execute(sql`insert into app.ponte_saida (tipo, entidade_id) values ('titulo', ${orderId})`));
    foraDoAr = true;
    const r1 = await enviarPara("jkgestao");
    expect(r1.erro).toBeTruthy();
    const [d] = await withSystem((tx) => tx.select().from(ponteDestino).where(eq(ponteDestino.sigla, "jkgestao")));
    expect(d.falhas).toBe(1);
    expect(d.proximaTentativaEm!.getTime()).toBeGreaterThan(Date.now());
    // Sem forçar, respeita a espera.
    foraDoAr = false;
    expect((await enviarPara("jkgestao")).adiado).toBe(true);
    recebidos = [];
    const r2 = await enviarPara("jkgestao", true);
    expect(r2.erro).toBeUndefined();
    expect(todos().some((e) => e.tipo === "titulo.upsert" && (e.dados as { ref: string }).ref === `diskchopp:tit:${orderId}`)).toBe(true);
  });
});

describe("Recebimento", () => {
  it("baixa do JK GESTÃO vira recebimento, não duplica e volta o título atualizado sem eco", async () => {
    const { rows } = await receivables(admin, { status: "open" });
    const alvo = rows.find((r) => r.orderId && r.openCents >= 1000)!;
    const orderId = alvo.orderId!;
    const contar = async () => (await getPool().query("select count(*)::int n from app.payments where order_id = $1 and status = 'valid'", [orderId])).rows[0].n as number;
    const antes = await contar();
    const pag = { ref: "jkgestao:pag:900", titulo_ref: `diskchopp:tit:${orderId}`, valor: 1000, data: "2026-12-20", forma: "boleto", observacao: "Boleto 555" };
    const r = await receberLote("jkgestao", { eventos: [ev("jkgestao:evt:1", "pagamento.registrado", pag)] });
    expect(r[0].resultado, r[0].mensagem).toBe("ok");
    expect(await contar()).toBe(antes + 1);
    // Mesmo evento de novo, e outro evento com o mesmo pagamento: nada duplica.
    expect((await receberLote("jkgestao", { eventos: [ev("jkgestao:evt:1", "pagamento.registrado", pag)] }))[0].mensagem).toMatch(/Já processado/);
    expect((await receberLote("jkgestao", { eventos: [ev("jkgestao:evt:2", "pagamento.registrado", pag)] }))[0].resultado).toBe("ok");
    expect(await contar()).toBe(antes + 1);

    const [p] = (await getPool().query("select * from app.payments where idempotency_key = 'ponte:jkgestao:pag:900'")).rows;
    expect(p.user_id).toBe("00000000-0000-4000-8000-00000000b0b0");

    recebidos = [];
    await enviarPara("jkgestao", true);
    const titulo = todos().find((e) => e.tipo === "titulo.upsert" && (e.dados as { ref: string }).ref === `diskchopp:tit:${orderId}`);
    expect(titulo).toBeTruthy();
    expect((titulo!.dados as { valor_pago: number }).valor_pago).toBe(alvo.paidCents + 1000);
    // Sem eco: o pagamento que veio de lá não volta como pagamento do DISK CHOPP.
    expect(todos().filter((e) => e.tipo === "pagamento.registrado")).toHaveLength(0);

    // Estorno feito lá estorna aqui.
    const e = await receberLote("jkgestao", { eventos: [ev("jkgestao:evt:3", "pagamento.estornado", { ref: "jkgestao:pag:900", motivo: "Boleto devolvido" })] });
    expect(e[0].resultado).toBe("ok");
    const st = (await getPool().query("select status from app.payments where idempotency_key = 'ponte:jkgestao:pag:900'")).rows[0];
    expect(st.status).toBe("reversed");
    // Estorno que veio de lá também não volta como evento.
    recebidos = [];
    await enviarPara("jkgestao", true);
    expect(todos().filter((x) => x.tipo === "pagamento.estornado")).toHaveLength(0);
  });

  it("recusa estorno de pagamento do DISK CHOPP e ignora títulos de outros sistemas", async () => {
    const [a, b] = await receberLote("jkgestao", {
      eventos: [
        ev("jkgestao:evt:10", "pagamento.estornado", { ref: "diskchopp:pag:00000000-0000-4000-8000-000000000001" }),
        ev("jkgestao:evt:11", "titulo.upsert", { ref: "jkgestao:tit:1", versao: 1, valor_total: 100, valor_pago: 0, valor_aberto: 100, situacao: "aberto" }),
      ],
    });
    expect(a.resultado).toBe("erro");
    expect(b.resultado).toBe("ignorado");
    // Evento dizendo ser de outra origem é recusado.
    const [c] = await receberLote("jkgestao", { eventos: [{ ...ev("x:evt:1", "cliente.upsert", { ref: "x:cli:1", nome: "X" }), origem: "multiempresas" }] });
    expect(c.resultado).toBe("erro");
  });

  it("liga cliente pelo CNPJ/CPF; sem documento vai para a lista e pode ser ligado na tela", async () => {
    const [c] = (await getPool().query("select id, document from app.customers where document <> '' and merged_into_id is null limit 1")).rows;
    await receberLote("jkgestao", {
      eventos: [
        ev("jkgestao:evt:20", "cliente.upsert", { ref: "jkgestao:cli:1", documento: c.document, nome: "Cliente Fictício A" }),
        ev("jkgestao:evt:21", "cliente.upsert", { ref: "jkgestao:cli:2", documento: null, nome: "Cliente Fictício Sem Doc" }),
      ],
    });
    const st = await ponteStatus(admin);
    expect(st.semVinculo.map((v) => v.refExterna)).toEqual(["jkgestao:cli:2"]);
    const auto = await getPool().query("select id_local from app.ponte_vinculo where ref_externa = 'jkgestao:cli:1'");
    expect(auto.rows[0].id_local).toBe(c.id);
    await ponteVincularCliente(admin, { vinculoId: st.semVinculo[0].id, customerId: c.id });
    expect((await ponteStatus(admin)).semVinculo).toHaveLength(0);
  });
});

describe("Cancelamento e conferência", () => {
  it("pedido cancelado vira titulo.cancelado; GET /titulos lista os alterados", async () => {
    const { rows } = await receivables(admin, { status: "open" });
    const orderId = rows.find((r) => r.orderId)!.orderId!;
    await cancelOrder(admin, orderId, { reason: "Teste da ponte" });
    recebidos = [];
    await enviarPara("jkgestao", true);
    expect(todos().some((e) => e.tipo === "titulo.cancelado" && (e.dados as { ref: string }).ref === `diskchopp:tit:${orderId}`)).toBe(true);

    const lista = await titulosAlterados(new Date(Date.now() - 3600_000).toISOString(), null);
    const meu = lista.titulos.find((t) => t!.ref === `diskchopp:tit:${orderId}`);
    expect(meu?.situacao).toBe("cancelado");
  });

  it("robô da ponte não aparece como pessoa nem perfil", async () => {
    const { listUsers } = await import("@/server/services/users");
    const { listRoles } = await import("@/server/services/settings");
    expect((await listUsers(admin)).some((u) => u.name === "Ponte financeira")).toBe(false);
    expect((await listRoles(admin)).some((r) => r.key === "ponte")).toBe(false);
  });
});
