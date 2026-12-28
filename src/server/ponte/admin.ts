import "server-only";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { requirePerm, type Ctx } from "../context";
import { withUser } from "../db/client";
import { customers, financialAccounts, ponteConfig, ponteDestino, ponteEntrada, ponteErro, ponteSaida, ponteVinculo } from "../db/schema";
import { audit } from "../audit";
import { ConflictError, NotFoundError } from "../errors";
import { parseInput } from "../services/common";
import { conferir, enfileirar, enviarHistorico, enviarPara, enviarTudo } from "./enviar";
import { NOME_PARCEIRO, PARCEIROS, isParceiro, parceiroConfig } from "./protocol";

/** Visão geral para a tela "Ponte financeira" (só administrador). Nada de segredo sai daqui. */
export async function ponteStatus(ctx: Ctx) {
  requirePerm(ctx, "settings.edit");
  return withUser(ctx.user.id, async (tx) => {
    const destinos = await tx.select().from(ponteDestino);
    const [{ ultimo }] = await tx.select({ ultimo: sql<number>`coalesce(max(${ponteSaida.id}),0)::bigint` }).from(ponteSaida);
    const parceiros = [];
    for (const p of PARCEIROS) {
      const c = parceiroConfig(p);
      const d = destinos.find((x) => x.sigla === p);
      const [{ n }] = await tx.select({ n: sql<number>`count(distinct (${ponteSaida.tipo}, ${ponteSaida.entidadeId}))::int` }).from(ponteSaida).where(gt(ponteSaida.id, d?.cursor ?? 0));
      parceiros.push({
        sigla: p,
        nome: NOME_PARCEIRO[p],
        temEndereco: !!c.url,
        temSegredo: !!c.segredo,
        ativo: !!c.url && !!c.segredo,
        pendentes: c.url && c.segredo ? n : 0,
        nuncaEnviou: !d || d.cursor === 0,
        ultimoSucessoEm: d?.ultimoSucessoEm ?? null,
        ultimoErro: d?.ultimoErro ?? null,
        falhas: d?.falhas ?? 0,
        proximaTentativaEm: d?.proximaTentativaEm ?? null,
        ultimaConferencia: d?.ultimaConferencia ?? null,
      });
    }
    const erros = await tx.select().from(ponteErro).where(isNull(ponteErro.resolvidoEm)).orderBy(desc(ponteErro.id)).limit(50);
    const recebidos = await tx.select().from(ponteEntrada).orderBy(desc(ponteEntrada.recebidoEm)).limit(20);
    const semVinculo = await tx
      .select()
      .from(ponteVinculo)
      .where(and(eq(ponteVinculo.tipo, "cliente"), isNull(ponteVinculo.idLocal), eq(ponteVinculo.ignorado, false)))
      .orderBy(desc(ponteVinculo.criadoEm))
      .limit(200);
    const [cfg] = await tx.select().from(ponteConfig).where(eq(ponteConfig.id, 1));
    const contas = await tx.select({ id: financialAccounts.id, name: financialAccounts.name }).from(financialAccounts).where(eq(financialAccounts.active, true));
    return { parceiros, erros, recebidos, semVinculo, contaBaixasId: cfg?.contaBaixasId ?? null, contas, diario: Number(ultimo) };
  });
}

export async function ponteEnviarAgora(ctx: Ctx) {
  requirePerm(ctx, "settings.edit");
  return enviarTudo(true);
}

export async function ponteConferirAgora(ctx: Ctx, sigla: string) {
  requirePerm(ctx, "settings.edit");
  if (!isParceiro(sigla)) throw new NotFoundError("Sistema desconhecido.");
  const r = await conferir(sigla);
  await enviarPara(sigla, true);
  return r;
}

export async function ponteEnviarHistorico(ctx: Ctx) {
  requirePerm(ctx, "settings.edit");
  const n = await enviarHistorico();
  await withUser(ctx.user.id, (tx) => audit(tx, ctx, { action: "ponte.historico", entity: "ponte", entityId: null, data: n }));
  const r = await enviarTudo(true);
  return { ...n, envio: r };
}

export async function ponteReenviarErro(ctx: Ctx, erroId: number) {
  requirePerm(ctx, "settings.edit");
  const [e] = await withUser(ctx.user.id, (tx) => tx.select().from(ponteErro).where(eq(ponteErro.id, erroId)));
  if (!e) throw new NotFoundError("Erro não encontrado.");
  if (e.sentido === "envio" && e.entidadeId) {
    const tipo = e.tipo.startsWith("cliente") ? "cliente" : e.tipo.startsWith("produto") ? "produto" : e.tipo.startsWith("pagamento") ? "pagamento" : "titulo";
    await enfileirar(tipo, [e.entidadeId]);
  }
  await withUser(ctx.user.id, (tx) => tx.update(ponteErro).set({ resolvidoEm: new Date() }).where(eq(ponteErro.id, erroId)));
  if (e.sentido === "envio") await enviarTudo(true);
}

export async function ponteResolverErros(ctx: Ctx) {
  requirePerm(ctx, "settings.edit");
  await withUser(ctx.user.id, (tx) => tx.update(ponteErro).set({ resolvidoEm: new Date() }).where(isNull(ponteErro.resolvidoEm)));
}

export async function ponteSalvarConta(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "settings.edit");
  const d = parseInput(z.object({ accountId: z.string().uuid().nullable() }), input);
  await withUser(ctx.user.id, async (tx) => {
    await tx.insert(ponteConfig).values({ id: 1, contaBaixasId: d.accountId }).onConflictDoUpdate({ target: ponteConfig.id, set: { contaBaixasId: d.accountId, atualizadoEm: new Date() } });
    await audit(tx, ctx, { action: "ponte.conta_baixas", entity: "ponte", entityId: null, data: { accountId: d.accountId } });
  });
}

/** Liga um cliente de outro sistema a um cliente do DISK CHOPP (ou ignora). */
export async function ponteVincularCliente(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "settings.edit");
  const d = parseInput(z.object({ vinculoId: z.string().uuid(), customerId: z.string().uuid().nullable(), ignorar: z.boolean().default(false) }), input);
  await withUser(ctx.user.id, async (tx) => {
    const [v] = await tx.select().from(ponteVinculo).where(eq(ponteVinculo.id, d.vinculoId));
    if (!v) throw new NotFoundError("Vínculo não encontrado.");
    if (d.customerId) {
      const [c] = await tx.select({ id: customers.id, kind: customers.kind }).from(customers).where(eq(customers.id, d.customerId));
      if (!c) throw new NotFoundError("Cliente não encontrado.");
      // Ponto fixo e evento são cadastros diferentes: não deixa ligar um no outro por engano.
      if (v.resumo.tipo && v.resumo.tipo !== c.kind)
        throw new ConflictError(`Lá o cliente é de ${v.resumo.tipo === "fixed" ? "ponto fixo" : "evento"}, e o escolhido aqui é de ${c.kind === "fixed" ? "ponto fixo" : "evento"}.`);
    }
    await tx.update(ponteVinculo).set({ idLocal: d.ignorar ? null : d.customerId, ignorado: d.ignorar, atualizadoEm: new Date() }).where(eq(ponteVinculo.id, d.vinculoId));
    await audit(tx, ctx, { action: d.ignorar ? "ponte.cliente_ignorado" : "ponte.cliente_vinculado", entity: "ponte_vinculo", entityId: d.vinculoId, data: { customerId: d.customerId } });
  });
  // Cliente ligado: manda a versão do DISK CHOPP (com a referência daqui) para o outro lado casar.
  if (d.customerId && !d.ignorar) {
    await enfileirar("cliente", [d.customerId]);
  }
}
