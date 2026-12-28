import "server-only";
import { and, asc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { todayISO } from "@/domain/dates";
import { withSystem, withUser } from "../db/client";
import { q } from "../services/common";
import { charges, orders, ponteDestino, ponteEntrada, ponteErro, ponteSaida } from "../db/schema";
import { dadosTitulos, montarClientes, montarPagamentos, montarProdutos, montarTitulos } from "./montar";
import { MAX_LOTE, NOME_PARCEIRO, cabecalhos, destinosAtivos, idLocalDe, parceiroConfig, tituloDados, type Evento, type Parceiro, type ResultadoEvento } from "./protocol";
import { roboCtx } from "./robo";

/** Espera entre novas tentativas após falha: 1 min, 5 min, 30 min, 2 h e depois 6 h. */
const ESPERA_MIN = [1, 5, 30, 120, 360];
const LINHAS_POR_RODADA = 400;
const RODADAS_MAX = 25;
const TIMEOUT_MS = 15000;

export type ResumoEnvio = { destino: Parceiro; enviados: number; recusados: number; erro?: string; adiado?: boolean };

async function garantirDestino(p: Parceiro) {
  await withSystem((tx) => tx.insert(ponteDestino).values({ sigla: p }).onConflictDoNothing());
}

/** Anota entidades para (re)envio — usado pelo histórico, conferência e botão "reenviar". */
export async function enfileirar(tipo: "cliente" | "titulo" | "pagamento" | "produto", ids: string[]) {
  if (!ids.length) return;
  await withSystem(async (tx) => {
    for (let i = 0; i < ids.length; i += 500) await tx.insert(ponteSaida).values(ids.slice(i, i + 500).map((entidadeId) => ({ tipo, entidadeId })));
  });
}

/** Primeira ligação: todo o histórico (clientes com pedido, pedidos confirmados, recebimentos). */
export type ResumoHistorico = { produtos: number; clientes: number; titulos: number; pagamentos: number };

/** Coloca na fila todo o cadastro (produtos e clientes, ponto fixo e evento) e todo o financeiro. */
export async function enviarHistorico(): Promise<ResumoHistorico> {
  // Roda como o robô da ponte: o modo "sistema" do banco não enxerga pedidos/clientes (RLS).
  const ctx = await roboCtx();
  return withUser(ctx.user.id, async (tx) => {
    const r = await tx.execute(sql`
      with pr as (
        insert into app.ponte_saida (tipo, entidade_id)
        select 'produto', id from app.products returning 1),
      c as (
        insert into app.ponte_saida (tipo, entidade_id)
        select 'cliente', id from app.customers returning 1),
      t as (
        insert into app.ponte_saida (tipo, entidade_id)
        select 'titulo', id from app.orders where status <> 'draft' returning 1),
      p as (
        insert into app.ponte_saida (tipo, entidade_id)
        select 'pagamento', id from app.payments where order_id is not null and status in ('valid','reversed') returning 1)
      select (select count(*) from pr)::int as produtos, (select count(*) from c)::int as clientes,
             (select count(*) from t)::int as titulos, (select count(*) from p)::int as pagamentos`);
    const x = r.rows[0] as ResumoHistorico;
    return { produtos: Number(x.produtos), clientes: Number(x.clientes), titulos: Number(x.titulos), pagamentos: Number(x.pagamentos) };
  });
}

async function post(p: Parceiro, caminho: string, eventos: Evento[]): Promise<{ ok: true; resultados: ResultadoEvento[] } | { ok: false; erro: string }> {
  const { url, segredo } = parceiroConfig(p);
  if (!url || !segredo) return { ok: false, erro: "Endereço ou segredo não configurado." };
  const corpo = JSON.stringify({ eventos });
  try {
    const r = await fetch(`${url}${caminho}`, { method: "POST", headers: cabecalhos(segredo, corpo), body: corpo, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    if (!r.ok) return { ok: false, erro: `O ${NOME_PARCEIRO[p]} respondeu ${r.status}.` };
    const j = (await r.json().catch(() => null)) as { resultados?: ResultadoEvento[] } | null;
    return { ok: true, resultados: Array.isArray(j?.resultados) ? j!.resultados : [] };
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return { ok: false, erro: timeout ? `O ${NOME_PARCEIRO[p]} não respondeu a tempo.` : `Não foi possível conectar ao ${NOME_PARCEIRO[p]}.` };
  }
}

/** Monta os eventos de um trecho do diário (só o estado mais recente de cada registro). */
async function eventosDoTrecho(linhas: { id: number; tipo: string; entidadeId: string }[]): Promise<{ eventos: Evento[]; origemDe: Map<string, { tipo: string; entidadeId: string }> }> {
  const ultimo = new Map<string, number>();
  for (const l of linhas) ultimo.set(`${l.tipo}:${l.entidadeId}`, Math.max(ultimo.get(`${l.tipo}:${l.entidadeId}`) ?? 0, l.id));
  const ids = (tipo: string) => [...ultimo.keys()].filter((k) => k.startsWith(`${tipo}:`)).map((k) => k.slice(tipo.length + 1));
  const ctx = await roboCtx();
  const eventos: Evento[] = [];
  const origemDe = new Map<string, { tipo: string; entidadeId: string }>();
  await withUser(ctx.user.id, async (tx) => {
    // Ordem: produtos → clientes → títulos → pagamentos (cada um já encontra do outro lado o que referencia).
    const juntar = (tipo: string, evs: Evento[], id: string) => {
      for (const e of evs) {
        eventos.push(e);
        origemDe.set(e.id, { tipo, entidadeId: id });
      }
    };
    for (const id of ids("produto")) juntar("produto", await montarProdutos(tx, [id], ultimo.get(`produto:${id}`)!), id);
    for (const id of ids("cliente")) juntar("cliente", await montarClientes(tx, [id], ultimo.get(`cliente:${id}`)!), id);
    for (const id of ids("titulo")) juntar("titulo", await montarTitulos(tx, [id], ultimo.get(`titulo:${id}`)!), id);
    for (const id of ids("pagamento")) juntar("pagamento", await montarPagamentos(tx, [id], ultimo.get(`pagamento:${id}`)!), id);
  });
  return { eventos, origemDe };
}

/** Entrega o diário pendente a um parceiro. `forcar` ignora a espera após falhas. */
export async function enviarPara(p: Parceiro, forcar = false): Promise<ResumoEnvio> {
  await garantirDestino(p);
  const resumo: ResumoEnvio = { destino: p, enviados: 0, recusados: 0 };
  const [d] = await withSystem((tx) => tx.select().from(ponteDestino).where(eq(ponteDestino.sigla, p)));
  if (!forcar && d.proximaTentativaEm && d.proximaTentativaEm > new Date()) return { ...resumo, adiado: true };
  let cursor = d.cursor;
  for (let rodada = 0; rodada < RODADAS_MAX; rodada++) {
    const linhas = await withSystem((tx) => tx.select().from(ponteSaida).where(gt(ponteSaida.id, cursor)).orderBy(asc(ponteSaida.id)).limit(LINHAS_POR_RODADA));
    if (!linhas.length) break;
    const ate = linhas[linhas.length - 1].id;
    const { eventos, origemDe } = await eventosDoTrecho(linhas);
    for (let i = 0; i < eventos.length; i += MAX_LOTE) {
      const lote = eventos.slice(i, i + MAX_LOTE);
      const r = await post(p, "/api/ponte/v1/eventos", lote);
      if (!r.ok) {
        const falhas = d.falhas + 1;
        const espera = ESPERA_MIN[Math.min(falhas - 1, ESPERA_MIN.length - 1)];
        await withSystem((tx) =>
          tx.update(ponteDestino).set({ cursor, falhas, ultimoErro: r.erro, ultimoEnvioEm: new Date(), proximaTentativaEm: new Date(Date.now() + espera * 60000) }).where(eq(ponteDestino.sigla, p)),
        );
        return { ...resumo, erro: r.erro };
      }
      resumo.enviados += lote.length;
      const recusados = r.resultados.filter((x) => x.resultado === "erro");
      resumo.recusados += recusados.length;
      if (recusados.length)
        await withSystem((tx) =>
          tx.insert(ponteErro).values(
            recusados.map((x) => ({ sentido: "envio", sistema: p, tipo: lote.find((e) => e.id === x.id)?.tipo ?? "?", entidadeId: origemDe.get(x.id)?.entidadeId ?? null, eventoId: x.id, mensagem: (x.mensagem || "Recusado pelo outro sistema.").slice(0, 300) })),
          ),
        );
    }
    cursor = ate;
    await withSystem((tx) => tx.update(ponteDestino).set({ cursor, falhas: 0, ultimoErro: null, proximaTentativaEm: null, ultimoEnvioEm: new Date(), ultimoSucessoEm: new Date() }).where(eq(ponteDestino.sigla, p)));
  }
  return resumo;
}

let emAndamento: Promise<ResumoEnvio[]> | null = null;
/** Envia para todos os parceiros configurados (uma rodada por vez neste servidor). */
export function enviarTudo(forcar = false): Promise<ResumoEnvio[]> {
  if (emAndamento) return emAndamento;
  emAndamento = (async () => {
    const out: ResumoEnvio[] = [];
    for (const p of destinosAtivos()) out.push(await enviarPara(p, forcar).catch((): ResumoEnvio => ({ destino: p, enviados: 0, recusados: 0, erro: "Falha interna ao enviar." })));
    return out;
  })().finally(() => {
    emAndamento = null;
  });
  return emAndamento;
}

/**
 * Conferência: pede ao parceiro os títulos alterados e compara os do DISK CHOPP com o nosso estado.
 * Diferença → reenvia o nosso. Também reenvia títulos que venceram nos últimos dias (situação "vencido").
 */
export async function conferir(p: Parceiro): Promise<{ verificados: number; divergentes: number; erro?: string }> {
  await garantirDestino(p);
  const { url, segredo } = parceiroConfig(p);
  const [d] = await withSystem((tx) => tx.select().from(ponteDestino).where(eq(ponteDestino.sigla, p)));
  const inicio = new Date();
  let verificados = 0;
  let divergentes = 0;
  let erro: string | undefined;

  // Venceram desde a última conferência (ou nos últimos 3 dias).
  const hoje = todayISO();
  const desdeDia = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  const ctx = await roboCtx();
  const vencidos = await withUser(ctx.user.id, (tx) =>
    tx
      .selectDistinct({ id: charges.orderId })
      .from(charges)
      .where(and(isNull(charges.cancelledAt), sql`${charges.dueDate} >= ${desdeDia} and ${charges.dueDate} < ${hoje}`, sql`coalesce((select sum(pa.amount_cents) from app.payment_allocations pa where pa.charge_id = ${q(charges.id)}),0) < ${charges.amountCents}`)),
  );
  await enfileirar("titulo", vencidos.map((v) => v.id).filter((x): x is string => !!x));

  if (url && segredo) {
    try {
      let cursor: string | null = null;
      for (let pagina = 0; pagina < 50; pagina++) {
        const qs = new URLSearchParams();
        if (d.conferidoAte) qs.set("desde", d.conferidoAte.toISOString());
        if (cursor) qs.set("cursor", cursor);
        const caminho = `/api/ponte/v1/titulos${qs.size ? `?${qs}` : ""}`;
        const h = cabecalhos(segredo, caminho);
        delete h["content-type"];
        const r = await fetch(`${url}${caminho}`, { headers: h, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
        if (!r.ok) {
          erro = `O ${NOME_PARCEIRO[p]} respondeu ${r.status} na conferência.`;
          break;
        }
        const j = (await r.json()) as { titulos?: unknown[]; proximo_cursor?: string | null };
        const deles = (j.titulos ?? []).map((t) => tituloDados.safeParse(t)).filter((x) => x.success).map((x) => x.data!);
        const nossos = deles.filter((t) => idLocalDe(t.ref, "tit"));
        verificados += deles.length;
        if (nossos.length) {
          const ids = nossos.map((t) => idLocalDe(t.ref, "tit")!);
          const atual = await withUser(ctx.user.id, (tx) => dadosTitulos(tx, ids, () => 0));
          const reenviar = nossos
            .filter((t) => {
              const a = atual.get(idLocalDe(t.ref, "tit")!);
              if (!a) return false;
              if ("cancelado" in a) return t.situacao !== "cancelado";
              return a.valor_total !== t.valor_total || a.valor_pago !== t.valor_pago || a.situacao !== t.situacao;
            })
            .map((t) => idLocalDe(t.ref, "tit")!);
          divergentes += reenviar.length;
          await enfileirar("titulo", reenviar);
        }
        cursor = j.proximo_cursor ?? null;
        if (!cursor) break;
      }
    } catch {
      erro = `Não foi possível conferir com o ${NOME_PARCEIRO[p]}.`;
    }
  }
  await withSystem((tx) =>
    tx
      .update(ponteDestino)
      .set({ ...(erro ? {} : { conferidoAte: inicio }), ultimaConferencia: { em: inicio.toISOString(), verificados, divergentes, ...(erro ? { erro } : {}) } })
      .where(eq(ponteDestino.sigla, p)),
  );
  return { verificados, divergentes, erro };
}

/** Limpa o diário já entregue a todos e registros antigos. */
export async function limpar() {
  await withSystem(async (tx) => {
    const ativos = destinosAtivos();
    const ds = ativos.length ? await tx.select({ cursor: ponteDestino.cursor }).from(ponteDestino).where(inArray(ponteDestino.sigla, ativos)) : [];
    if (ds.length === ativos.length && ativos.length) {
      const min = Math.min(...ds.map((x) => x.cursor));
      await tx.delete(ponteSaida).where(and(lte(ponteSaida.id, min), sql`${ponteSaida.criadoEm} < now() - interval '1 day'`));
    } else if (!ativos.length) {
      await tx.delete(ponteSaida).where(sql`${ponteSaida.criadoEm} < now() - interval '30 days'`);
    }
    await tx.delete(ponteEntrada).where(sql`${ponteEntrada.recebidoEm} < now() - interval '180 days'`);
    await tx.delete(ponteErro).where(sql`${ponteErro.resolvidoEm} < now() - interval '60 days'`);
  });
}

/** Rotina diária (agendada na Vercel): reenvia pendências, confere e limpa. */
export async function rotinaDiaria() {
  const envio = await enviarTudo(true);
  const conferencias = [];
  for (const p of destinosAtivos()) conferencias.push({ destino: p, ...(await conferir(p)) });
  const envio2 = await enviarTudo(true);
  await limpar();
  return { envio, conferencias, envio2 };
}

/** Pedidos alterados desde uma data (para a conferência dos outros sistemas). */
export async function titulosAlterados(desde: string | null, cursor: string | null, limite = 200) {
  const ctx = await roboCtx();
  return withUser(ctx.user.id, async (tx) => {
    const d = desde && !Number.isNaN(Date.parse(desde)) ? new Date(desde).toISOString() : "1970-01-01T00:00:00Z";
    const rows = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          sql`${orders.status} <> 'draft'`,
          cursor ? gt(orders.id, cursor) : undefined,
          sql`(${orders.updatedAt} > ${d}::timestamptz
            or exists (select 1 from app.charges c where c.order_id = ${orders.id} and c.created_at > ${d}::timestamptz)
            or exists (select 1 from app.payments p where p.order_id = ${orders.id} and p.created_at > ${d}::timestamptz))`,
        ),
      )
      .orderBy(asc(orders.id))
      .limit(limite + 1);
    const pagina = rows.slice(0, limite).map((r) => r.id);
    const versoes = new Map(
      (
        await tx.execute(sql`select entidade_id::text as id, max(id)::bigint as v from app.ponte_saida where tipo = 'titulo' and entidade_id = any(${`{${pagina.join(",")}}`}::uuid[]) group by 1`)
      ).rows.map((r) => [(r as { id: string }).id, Number((r as { v: number }).v)]),
    );
    const dados = await dadosTitulos(tx, pagina, (id) => versoes.get(id) ?? 0);
    const titulos = pagina
      .map((id) => dados.get(id))
      .filter(Boolean)
      .map((t) => ("cancelado" in t! ? { ref: t!.ref, versao: t!.versao, situacao: "cancelado", valor_total: 0, valor_pago: 0, valor_aberto: 0, atualizado_em: t!.cancelado_em } : t));
    return { titulos, proximo_cursor: rows.length > limite ? pagina[pagina.length - 1] : null };
  });
}

