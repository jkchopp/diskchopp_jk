import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { todayISO } from "@/domain/dates";
import type { Tx } from "../db/client";
import { q } from "../services/common";
import { charges, companySettings, customerPrices, customers, orders, payments, ponteVinculo, productVariants, products } from "../db/schema";
import { barrelCentsFromPerLiter } from "@/domain/money";
import { FORMA_PARA_CONTRATO, SIGLA, refLocal, tipoClienteContrato, type Evento, type TituloDados } from "./protocol";
import { PONTE_USER_ID } from "./robo";

type Plano = { method?: string; amountCents?: number; boleto?: { issueDate?: string; days?: number; idCode?: string; code?: string; feeCents?: number; dueDateOverride?: string | null } };

function addDias(iso: string, d: number) {
  const t = new Date(`${iso}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + d);
  return t.toISOString().slice(0, 10);
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : new Date().toISOString());

function evento(tipo: Evento["tipo"], chave: string, dados: unknown): Evento {
  return { id: `${SIGLA}:evt:${chave}`, tipo, origem: SIGLA, ocorrido_em: new Date().toISOString(), dados };
}

async function empresa(tx: Tx) {
  const [s] = await tx.select({ doc: companySettings.document, nome: companySettings.legalName }).from(companySettings).where(eq(companySettings.id, 1));
  return { documento: s?.doc ? s.doc.replace(/\D/g, "") || null : null, nome: s?.nome ?? null };
}

const doc = (d: string | null | undefined) => (d ? d.replace(/\D/g, "") || null : null);
const vazio = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

/**
 * Cadastro completo do cliente. O DISK CHOPP é o sistema principal: quem recebe cria se não
 * existir e atualiza se já existir (pela `ref`). `tipo` (ponto_fixo/evento) vai sempre.
 */
export async function montarClientes(tx: Tx, ids: string[], versao: number): Promise<Evento[]> {
  if (!ids.length) return [];
  const rows = await tx.select().from(customers).where(inArray(customers.id, ids));
  const precos = await tx
    .select({ c: customerPrices.customerId, p: customerPrices.productId, litros: customerPrices.liters, e4: customerPrices.priceE4 })
    .from(customerPrices)
    .where(and(inArray(customerPrices.customerId, ids), isNull(customerPrices.validTo)));
  return rows.map((c) => {
    const a = c.address ?? {};
    const temEndereco = Object.values(a).some((v) => typeof v === "string" && v.trim());
    return evento("cliente.upsert", `cli:${c.id}:${versao}`, {
      ref: refLocal.cliente(c.id),
      versao,
      tipo: tipoClienteContrato(c.kind),
      documento: doc(c.document),
      nome: c.legalName || c.name,
      nome_fantasia: c.name,
      telefone: vazio(c.phone),
      email: vazio(c.email),
      endereco: temEndereco
        ? { logradouro: vazio(a.street), numero: vazio(a.number), complemento: vazio(a.complement), bairro: vazio(a.district), cidade: vazio(a.city), uf: vazio(a.state), cep: doc(a.zip) }
        : null,
      contatos: (c.contacts ?? []).map((k) => ({ nome: k.name, cargo: k.role ?? null, telefone: k.phone ?? null })),
      condicao_pagamento: vazio(c.paymentTerms),
      situacao: c.mergedIntoId || c.commercialStatus === "inactive" ? "inativo" : c.commercialStatus === "prospect" ? "prospecto" : "ativo",
      ativo: !c.mergedIntoId && c.commercialStatus !== "inactive",
      // Cadastro juntado a outro: quem recebe junta/desativa este e passa a usar o indicado.
      mesclado_em: c.mergedIntoId ? refLocal.cliente(c.mergedIntoId) : null,
      precos_especiais: precos
        .filter((x) => x.c === c.id)
        .map((x) => ({ produto_ref: refLocal.produto(x.p), litros: x.litros, preco_litro_e4: x.e4, valor_barril: barrelCentsFromPerLiter(x.e4, x.litros) })),
      atualizado_em: iso(c.updatedAt),
    });
  });
}

/** Produto com as litragens e os preços de tabela (ponto fixo e evento). Custo não sai do DISK CHOPP. */
export async function montarProdutos(tx: Tx, ids: string[], versao: number): Promise<Evento[]> {
  if (!ids.length) return [];
  const rows = await tx.select().from(products).where(inArray(products.id, ids));
  const vars = await tx.select().from(productVariants).where(inArray(productVariants.productId, ids));
  const cent = (e4: number | null, l: number) => (e4 == null ? null : barrelCentsFromPerLiter(e4, l));
  return rows.map((p) =>
    evento("produto.upsert", `prod:${p.id}:${versao}`, {
      ref: refLocal.produto(p.id),
      versao,
      nome: p.name,
      marca: p.brand,
      tipo_cerveja: p.beerType,
      ativo: p.status === "active",
      variantes: vars
        .filter((v) => v.productId === p.id)
        .sort((x, y) => x.liters - y.liters)
        .map((v) => ({
          litros: v.liters,
          ativo: v.status === "active" && p.status === "active",
          valor_barril_ponto_fixo: cent(v.priceFixedE4, v.liters),
          valor_barril_evento: cent(v.priceEventE4, v.liters),
          preco_litro_ponto_fixo_e4: v.priceFixedE4,
          preco_litro_evento_e4: v.priceEventE4,
        })),
      atualizado_em: iso(p.updatedAt),
    }),
  );
}

/** Estado financeiro do pedido como título (sem itens). */
export async function dadosTitulos(tx: Tx, ids: string[], versao: (id: string) => number): Promise<Map<string, TituloDados | { cancelado: true; ref: string; versao: number; motivo: string; cancelado_em: string }>> {
  const out = new Map<string, TituloDados | { cancelado: true; ref: string; versao: number; motivo: string; cancelado_em: string }>();
  if (!ids.length) return out;
  const emp = await empresa(tx);
  const today = todayISO();
  const ords = await tx
    .select({ o: orders, doc: customers.document })
    .from(orders)
    .leftJoin(customers, eq(customers.id, orders.customerId))
    .where(inArray(orders.id, ids));
  const chs = await tx
    .select({
      orderId: charges.orderId,
      amount: charges.amountCents,
      due: charges.dueDate,
      boleto: charges.boletoCode,
      kind: charges.kind,
      paid: sql<number>`coalesce((select sum(pa.amount_cents) from app.payment_allocations pa where pa.charge_id = ${q(charges.id)}),0)::int`,
    })
    .from(charges)
    .where(and(inArray(charges.orderId, ids), isNull(charges.cancelledAt)));
  for (const { o, doc } of ords) {
    const ref = refLocal.titulo(o.id);
    if (o.deletedAt || o.cancelledAt || o.status === "cancelled") {
      out.set(o.id, { cancelado: true, ref, versao: versao(o.id), motivo: o.deletedAt ? o.deleteReason || "Pedido excluído" : o.cancelReason || "Pedido cancelado", cancelado_em: iso(o.deletedAt ?? o.cancelledAt) });
      continue;
    }
    if (o.status === "draft") continue;
    const mine = chs.filter((c) => c.orderId === o.id);
    const total = mine.reduce((s, c) => s + c.amount, 0);
    const pago = Math.min(total, Math.max(0, mine.reduce((s, c) => s + c.paid, 0)));
    const aberto = total - pago;
    const abertas = mine.filter((c) => c.paid < c.amount && c.due).map((c) => c.due!).sort();
    const vencimento = abertas[0] ?? mine.map((c) => c.due).filter(Boolean).sort()[0] ?? null;
    const situacao = total > 0 && aberto === 0 ? "pago" : aberto > 0 && vencimento && vencimento < today ? "vencido" : pago > 0 ? "parcial" : total === 0 ? "pago" : "aberto";
    const plano = (Array.isArray(o.paymentPlan) ? o.paymentPlan : []) as Plano[];
    const bol = plano.find((p) => p.method === "boleto" && p.boleto)?.boleto;
    const parcelas = plano.map((p) => {
      const b = p.boleto;
      const venc = b ? (b.dueDateOverride || (b.issueDate ? addDias(b.issueDate, b.days ?? 0) : null)) : null;
      return {
        vencimento: venc,
        valor: p.amountCents ?? 0,
        forma: FORMA_PARA_CONTRATO[p.method ?? ""] ?? "outro",
        boleto_codigo: b?.idCode || null,
        linha_digitavel: b?.code || null,
      };
    });
    out.set(o.id, {
      ref,
      versao: versao(o.id),
      empresa: emp,
      cliente_ref: refLocal.cliente(o.customerId),
      cliente_documento: doc ? doc.replace(/\D/g, "") || null : null,
      numero: o.externalRef || String(o.number),
      descricao: `Pedido #${o.number}`,
      emissao: o.orderDate,
      vencimento,
      valor_total: total,
      valor_pago: pago,
      valor_aberto: aberto,
      situacao,
      forma_prevista: plano[0]?.method ? (FORMA_PARA_CONTRATO[plano[0].method] ?? "outro") : null,
      boleto: bol ? { codigo: bol.idCode || mine.find((c) => c.kind === "order")?.boleto || null, linha_digitavel: bol.code || null, taxa: bol.feeCents ?? 0, prazo_dias: bol.days ?? null } : null,
      parcelas: parcelas.length ? parcelas : null,
      atualizado_em: iso(o.updatedAt),
    });
  }
  return out;
}

export async function montarTitulos(tx: Tx, ids: string[], versao: number): Promise<Evento[]> {
  const m = await dadosTitulos(tx, ids, () => versao);
  return [...m.entries()].map(([id, d]) =>
    "cancelado" in d
      ? evento("titulo.cancelado", `tit:${id}:${versao}`, { ref: d.ref, versao: d.versao, motivo: d.motivo, cancelado_em: d.cancelado_em })
      : evento("titulo.upsert", `tit:${id}:${versao}`, d),
  );
}

export async function montarPagamentos(tx: Tx, ids: string[], versao: number): Promise<Evento[]> {
  if (!ids.length) return [];
  const rows = await tx.select().from(payments).where(inArray(payments.id, ids));
  // Pagamentos que vieram pela ponte (chave "ponte:") não voltam (sem eco); estorno feito aqui por pessoa volta.
  const out: Evento[] = [];
  for (const p of rows) {
    if (!p.orderId || p.status === "reversal") continue;
    const daPonte = (p.idempotencyKey ?? "").startsWith("ponte:");
    if (p.status === "valid" && !daPonte) {
      out.push(
        evento("pagamento.registrado", `pag:${p.id}`, {
          ref: refLocal.pagamento(p.id),
          titulo_ref: refLocal.titulo(p.orderId),
          valor: p.amountCents,
          data: p.receivedOn,
          forma: FORMA_PARA_CONTRATO[p.method] ?? "outro",
          observacao: p.reference || null,
          registrado_em: iso(p.createdAt),
        }),
      );
    } else if (p.status === "reversed") {
      const [rev] = await tx.select().from(payments).where(eq(payments.reversalOfId, p.id));
      if (daPonte && (!rev || rev.userId === PONTE_USER_ID)) continue;
      out.push(
        evento("pagamento.estornado", `pag:${p.id}:estorno`, {
          ref: daPonte ? (await refExternaPagamento(tx, p.id)) ?? refLocal.pagamento(p.id) : refLocal.pagamento(p.id),
          titulo_ref: refLocal.titulo(p.orderId),
          motivo: p.reversalReason || "Estornado",
          estornado_em: iso(rev?.createdAt),
        }),
      );
    }
  }
  void versao;
  return out;
}

/** Referência (no outro sistema) de um pagamento que veio pela ponte. */
async function refExternaPagamento(tx: Tx, paymentId: string) {
  const [v] = await tx.select({ ref: ponteVinculo.refExterna }).from(ponteVinculo).where(and(eq(ponteVinculo.tipo, "pagamento"), eq(ponteVinculo.idLocal, paymentId)));
  return v?.ref ?? null;
}
