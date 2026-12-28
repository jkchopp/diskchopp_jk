import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { todayISO } from "@/domain/dates";
import { withSystem, withUser } from "../db/client";
import { customers, orders, payments, ponteBoleto, ponteConfig, ponteEntrada, ponteErro, ponteVinculo } from "../db/schema";
import { AppError, ConflictError } from "../errors";
import { defaultAccountFor, registerPayment, reversePayment } from "../services/payments";
import {
  NOME_PARCEIRO,
  TIPOS,
  boletoDados,
  tipoClienteLocal,
  clienteDados,
  estornoDados,
  eventoBase,
  formaLocal,
  idLocalDe,
  loteSchema,
  pagamentoDados,
  type Parceiro,
  type ResultadoEvento,
  type TipoEvento,
} from "./protocol";
import { roboCtx } from "./robo";

class Ignorado extends Error {}

/** Mensagem segura (sem dados pessoais / detalhes internos). */
function mensagemSegura(e: unknown): string {
  if (e instanceof AppError) return e.message.slice(0, 200);
  if (e instanceof Error && e.name === "ZodError") return "Formato inválido.";
  return "Erro ao aplicar o evento.";
}

async function vincularCliente(origem: Parceiro, dados: unknown) {
  const c = clienteDados.parse(dados);
  if (idLocalDe(c.ref, "cli")) throw new Ignorado("Cliente do próprio DISK CHOPP.");
  const kind = tipoClienteLocal(c.tipo);
  const resumo = { nome: c.nome_fantasia || c.nome, documento: c.documento, telefone: c.telefone ?? undefined, tipo: kind ?? undefined };
  await withSystem(async (tx) => {
    const [v] = await tx.select().from(ponteVinculo).where(eq(ponteVinculo.refExterna, c.ref));
    if (v) {
      await tx.update(ponteVinculo).set({ resumo, atualizadoEm: new Date() }).where(eq(ponteVinculo.id, v.id));
      if (v.idLocal || v.ignorado) return;
    }
    let idLocal: string | null = idLocalDe(c.ref_principal, "cli");
    if (!idLocal && c.documento && c.documento.length >= 11) {
      // Mesmo CNPJ/CPF pode ter um cadastro de ponto fixo e outro de evento: nunca misturar.
      const ctx = await roboCtx();
      const achados = await withUser(ctx.user.id, (t2) =>
        t2
          .select({ id: customers.id, kind: customers.kind })
          .from(customers)
          .where(and(isNull(customers.mergedIntoId), sql`regexp_replace(${customers.document}, '\\D', '', 'g') = ${c.documento}`))
          .limit(5),
      );
      const candidatos = kind ? achados.filter((x) => x.kind === kind) : achados;
      if (candidatos.length === 1) idLocal = candidatos[0].id;
    }
    if (v) await tx.update(ponteVinculo).set({ idLocal }).where(eq(ponteVinculo.id, v.id));
    else await tx.insert(ponteVinculo).values({ origem, tipo: "cliente", refExterna: c.ref, idLocal, resumo });
  });
}

async function contaParaBaixa(metodo: string) {
  const [cfg] = await withSystem((tx) => tx.select().from(ponteConfig).where(eq(ponteConfig.id, 1)));
  if (cfg?.contaBaixasId) return cfg.contaBaixasId;
  const ctx = await roboCtx();
  return (await defaultAccountFor(ctx, metodo)) ?? (await defaultAccountFor(ctx, "boleto"));
}

async function aplicarPagamento(origem: Parceiro, dados: unknown) {
  const p = pagamentoDados.parse(dados);
  const orderId = idLocalDe(p.titulo_ref, "tit");
  if (!orderId) throw new Ignorado("Título de outro sistema (o DISK CHOPP só recebe baixas dos seus pedidos).");
  if (idLocalDe(p.ref, "pag")) throw new Ignorado("Pagamento do próprio DISK CHOPP.");
  const [ja] = await withSystem((tx) => tx.select().from(ponteVinculo).where(eq(ponteVinculo.refExterna, p.ref)));
  if (ja?.idLocal) return;
  const metodo = formaLocal(p.forma);
  const accountId = await contaParaBaixa(metodo);
  if (!accountId) throw new ConflictError("Nenhuma conta definida para baixas da ponte. Escolha na tela Ponte financeira.");
  const ctx = await roboCtx();
  const hoje = todayISO();
  const ref = `${NOME_PARCEIRO[origem]}: ${p.observacao || p.ref}`.slice(0, 120);
  const r = await registerPayment(ctx, {
    orderId,
    amountCents: p.valor,
    method: metodo,
    accountId,
    receivedOn: p.data > hoje ? hoje : p.data,
    reference: ref,
    notes: "Recebido pela Ponte financeira",
    idempotencyKey: `ponte:${p.ref}`.slice(0, 200),
  });
  await withSystem((tx) =>
    tx
      .insert(ponteVinculo)
      .values({ origem, tipo: "pagamento", refExterna: p.ref, idLocal: r.paymentId })
      .onConflictDoUpdate({ target: ponteVinculo.refExterna, set: { idLocal: r.paymentId, atualizadoEm: new Date() } }),
  );
}

async function aplicarEstorno(origem: Parceiro, dados: unknown) {
  const e = estornoDados.parse(dados);
  if (idLocalDe(e.ref, "pag")) throw new ConflictError("Pagamento registrado no DISK CHOPP só pode ser estornado no DISK CHOPP.");
  const [v] = await withSystem((tx) => tx.select().from(ponteVinculo).where(and(eq(ponteVinculo.refExterna, e.ref), eq(ponteVinculo.tipo, "pagamento"))));
  if (!v?.idLocal) throw new Ignorado("Pagamento não conhecido aqui.");
  const ctx = await roboCtx();
  const [pg] = await withUser(ctx.user.id, (tx) => tx.select({ status: payments.status }).from(payments).where(eq(payments.id, v.idLocal!)));
  if (!pg || pg.status !== "valid") return;
  await reversePayment(ctx, { paymentId: v.idLocal, reason: (e.motivo || `Estornado no ${NOME_PARCEIRO[origem]}`).slice(0, 300), idempotencyKey: `ponte:est:${e.ref}`.slice(0, 200) });
}

/** Boleto gerado em outro sistema para um pedido do DISK CHOPP: guarda e mostra no pedido (não altera valores). */
async function aplicarBoleto(origem: Parceiro, dados: unknown) {
  const b = boletoDados.parse(dados);
  const orderId = idLocalDe(b.titulo_ref, "tit");
  if (!orderId) throw new Ignorado("Boleto de título de outro sistema.");
  const ctx = await roboCtx();
  const [o] = await withUser(ctx.user.id, (tx) => tx.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId)));
  if (!o) throw new Ignorado("Pedido não encontrado no DISK CHOPP.");
  const quando = b.atualizado_em && !Number.isNaN(Date.parse(b.atualizado_em)) ? new Date(b.atualizado_em) : null;
  const valores = {
    origem,
    orderId,
    parcela: b.parcela ?? null,
    numeroDocumento: b.numero_documento ?? null,
    nossoNumero: b.nosso_numero ?? null,
    banco: b.banco ?? null,
    linhaDigitavel: b.linha_digitavel ?? null,
    codigoBarras: b.codigo_barras ?? null,
    emissao: b.emissao ?? null,
    vencimento: b.vencimento ?? null,
    valorCents: b.valor,
    situacao: b.situacao,
    atualizadoOrigem: quando,
    atualizadoEm: new Date(),
  };
  await withSystem(async (tx) => {
    const [atual] = await tx.select({ id: ponteBoleto.id, quando: ponteBoleto.atualizadoOrigem }).from(ponteBoleto).where(eq(ponteBoleto.ref, b.ref));
    if (!atual) {
      await tx.insert(ponteBoleto).values({ ref: b.ref, ...valores });
      return;
    }
    // Chegou fora de ordem: mantém o mais novo.
    if (atual.quando && quando && quando < atual.quando) throw new Ignorado("Versão antiga do boleto.");
    await tx.update(ponteBoleto).set(valores).where(eq(ponteBoleto.id, atual.id));
  });
}

async function aplicar(origem: Parceiro, tipo: TipoEvento, dados: unknown) {
  switch (tipo) {
    case "cliente.upsert":
      return vincularCliente(origem, dados);
    case "pagamento.registrado":
      return aplicarPagamento(origem, dados);
    case "pagamento.estornado":
      return aplicarEstorno(origem, dados);
    case "boleto.upsert":
      return aplicarBoleto(origem, dados);
    case "produto.upsert":
      throw new Ignorado("O DISK CHOPP é o sistema principal de produtos e preços.");
    case "titulo.upsert":
    case "titulo.cancelado":
      // O DISK CHOPP é dono dos seus títulos; títulos de outros sistemas não entram aqui.
      throw new Ignorado("Títulos de outros sistemas não são importados no DISK CHOPP.");
  }
}

/** Processa um lote recebido (assinatura já conferida). Cada evento tem seu próprio resultado. */
export async function receberLote(origem: Parceiro, corpo: unknown): Promise<ResultadoEvento[]> {
  const lote = loteSchema.parse(corpo);
  const out: ResultadoEvento[] = [];
  for (const bruto of lote.eventos) {
    const b = eventoBase.safeParse(bruto);
    if (!b.success) {
      out.push({ id: String((bruto as { id?: unknown })?.id ?? "?"), resultado: "erro", mensagem: "Formato inválido." });
      continue;
    }
    const ev = b.data;
    if (ev.origem !== origem) {
      out.push({ id: ev.id, resultado: "erro", mensagem: "Origem do evento diferente de quem enviou." });
      continue;
    }
    if (!(TIPOS as readonly string[]).includes(ev.tipo)) {
      out.push({ id: ev.id, resultado: "ignorado", mensagem: "Tipo de evento desconhecido." });
      continue;
    }
    const [visto] = await withSystem((tx) => tx.select().from(ponteEntrada).where(eq(ponteEntrada.eventoId, ev.id)));
    if (visto && visto.resultado !== "erro") {
      out.push({ id: ev.id, resultado: visto.resultado as "ok" | "ignorado", mensagem: "Já processado." });
      continue;
    }
    let res: ResultadoEvento;
    try {
      await aplicar(origem, ev.tipo as TipoEvento, ev.dados);
      res = { id: ev.id, resultado: "ok" };
    } catch (e) {
      res = e instanceof Ignorado ? { id: ev.id, resultado: "ignorado", mensagem: e.message } : { id: ev.id, resultado: "erro", mensagem: mensagemSegura(e) };
    }
    await withSystem(async (tx) => {
      await tx
        .insert(ponteEntrada)
        .values({ eventoId: ev.id, origem, tipo: ev.tipo, resultado: res.resultado, mensagem: res.mensagem ?? "" })
        .onConflictDoUpdate({ target: ponteEntrada.eventoId, set: { resultado: res.resultado, mensagem: res.mensagem ?? "", recebidoEm: new Date() } });
      if (res.resultado === "erro") await tx.insert(ponteErro).values({ sentido: "recebimento", sistema: origem, tipo: ev.tipo, eventoId: ev.id, mensagem: res.mensagem ?? "Erro" });
    });
    out.push(res);
  }
  return out;
}
