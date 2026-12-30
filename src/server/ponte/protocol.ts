/**
 * Ponte financeira — contrato v1 (docs/ponte-financeira.md).
 * Formato das mensagens, assinatura HMAC e configuração por variáveis de ambiente.
 * Segredos e endereços nunca saem do servidor nem vão para logs/mensagens de erro.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const SIGLA = "diskchopp";
/** Sistemas com quem o DISK CHOPP pode conversar. */
export const PARCEIROS = ["jkgestao", "multiempresas"] as const;
export type Parceiro = (typeof PARCEIROS)[number];
export const NOME_PARCEIRO: Record<Parceiro, string> = { jkgestao: "JK GESTÃO", multiempresas: "Gestão Multi Empresas" };

export const JANELA_ASSINATURA_S = 5 * 60;
export const MAX_LOTE = 100;

export function isParceiro(s: string): s is Parceiro {
  return (PARCEIROS as readonly string[]).includes(s);
}

/** Lê a configuração do parceiro (só no servidor). URL é a base, ex.: https://gestao.exemplo.com */
export function parceiroConfig(p: Parceiro): { url: string | null; segredo: string | null } {
  const up = p.toUpperCase();
  const url = (process.env[`PONTE_URL_${up}`] ?? "").trim().replace(/\/+$/, "");
  const segredo = (process.env[`PONTE_SEGREDO_${up}`] ?? "").trim();
  return { url: url || null, segredo: segredo.length >= 16 ? segredo : null };
}

/** Parceiros para quem enviamos (endereço + segredo configurados). */
/** Ponte financeira desligada por padrão: só funciona com PONTE_LIGADA=true no servidor. */
export function ponteLigada(): boolean {
  return process.env.PONTE_LIGADA === "true";
}

export function destinosAtivos(): Parceiro[] {
  if (!ponteLigada()) return [];
  return PARCEIROS.filter((p) => {
    const c = parceiroConfig(p);
    return !!c.url && !!c.segredo;
  });
}

export function pontaAtiva(): boolean {
  if (!ponteLigada()) return false;
  return PARCEIROS.some((p) => !!parceiroConfig(p).segredo);
}

export function assinar(segredo: string, timestamp: string, corpo: string): string {
  return createHmac("sha256", segredo).update(`${timestamp}.${corpo}`).digest("hex");
}

export function cabecalhos(segredo: string, corpo: string, agora = Date.now()): Record<string, string> {
  const ts = String(Math.floor(agora / 1000));
  return {
    "content-type": "application/json",
    "x-ponte-origem": SIGLA,
    "x-ponte-timestamp": ts,
    "x-ponte-assinatura": assinar(segredo, ts, corpo),
  };
}

export type Verificacao = { ok: true; origem: Parceiro } | { ok: false; status: number; erro: string };

/** Confere origem, horário e assinatura. Resposta genérica para não ajudar quem tenta adivinhar. */
export function verificar(h: { origem: string | null; timestamp: string | null; assinatura: string | null }, corpo: string, agora = Date.now()): Verificacao {
  const negado = { ok: false as const, status: 401, erro: "Assinatura inválida." };
  if (!ponteLigada()) return { ok: false as const, status: 404, erro: "Não encontrado." };
  if (!h.origem || !isParceiro(h.origem) || !h.timestamp || !h.assinatura) return negado;
  const { segredo } = parceiroConfig(h.origem);
  if (!segredo) return negado;
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts) || Math.abs(agora / 1000 - ts) > JANELA_ASSINATURA_S) return negado;
  const esperado = Buffer.from(assinar(segredo, h.timestamp, corpo), "hex");
  const recebido = Buffer.from(h.assinatura, "hex");
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return negado;
  return { ok: true, origem: h.origem };
}

// ─────────────── Mensagens ───────────────

const cent = z.number().int();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const doc = z
  .string()
  .nullish()
  .transform((v) => (v ? v.replace(/\D/g, "") || null : null));

export const clienteDados = z.object({
  ref: z.string().min(3).max(200),
  documento: doc,
  nome: z.string().max(300).default(""),
  nome_fantasia: z.string().max(300).nullish(),
  telefone: z.string().max(60).nullish(),
  email: z.string().max(200).nullish(),
  /** "ponto_fixo" ou "evento" (aceita "eventual" de versões antigas). */
  tipo: z.string().max(30).nullish(),
  /** Quando o cliente de lá foi criado a partir do DISK CHOPP: a ref do DISK CHOPP ("diskchopp:cli:<id>"). */
  ref_principal: z.string().max(200).nullish(),
  atualizado_em: z.string().nullish(),
});

/** Tipo de cliente no contrato ⇄ DISK CHOPP. Nunca adivinhar: sem tipo conhecido → null. */
export function tipoClienteContrato(kind: string): "ponto_fixo" | "evento" {
  return kind === "fixed" ? "ponto_fixo" : "evento";
}
export function tipoClienteLocal(tipo: string | null | undefined): "fixed" | "event" | null {
  const t = (tipo ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  if (t === "ponto_fixo" || t === "fixo") return "fixed";
  if (t === "evento" || t === "eventual") return "event";
  return null;
}

export const parcela = z.object({
  vencimento: dia.nullish(),
  valor: cent,
  forma: z.string().max(30).nullish(),
  boleto_codigo: z.string().max(120).nullish(),
  linha_digitavel: z.string().max(200).nullish(),
});

export const tituloDados = z.object({
  ref: z.string().min(3).max(200),
  versao: z.number().int(),
  empresa: z.object({ documento: doc, nome: z.string().max(300).nullish() }).nullish(),
  cliente_ref: z.string().max(200).nullish(),
  cliente_documento: doc,
  numero: z.string().max(80).nullish(),
  descricao: z.string().max(300).nullish(),
  emissao: dia.nullish(),
  vencimento: dia.nullish(),
  valor_total: cent,
  valor_pago: cent,
  valor_aberto: cent,
  situacao: z.enum(["aberto", "parcial", "pago", "vencido", "cancelado"]),
  forma_prevista: z.string().max(30).nullish(),
  boleto: z
    .object({ codigo: z.string().max(120).nullish(), linha_digitavel: z.string().max(200).nullish(), taxa: cent.nullish(), prazo_dias: z.number().int().nullish() })
    .nullish(),
  parcelas: z.array(parcela).max(48).nullish(),
  atualizado_em: z.string().nullish(),
});

export const pagamentoDados = z.object({
  ref: z.string().min(3).max(200),
  titulo_ref: z.string().min(3).max(200),
  valor: z.number().int().positive(),
  data: dia,
  forma: z.string().max(30).nullish(),
  observacao: z.string().max(300).nullish(),
  registrado_em: z.string().nullish(),
});

export const estornoDados = z.object({
  ref: z.string().min(3).max(200),
  titulo_ref: z.string().max(200).nullish(),
  motivo: z.string().max(300).nullish(),
  estornado_em: z.string().nullish(),
});

export const canceladoDados = z.object({
  ref: z.string().min(3).max(200),
  versao: z.number().int().nullish(),
  motivo: z.string().max(300).nullish(),
  cancelado_em: z.string().nullish(),
});

export const boletoDados = z.object({
  ref: z.string().min(3).max(200),
  titulo_ref: z.string().min(3).max(200),
  parcela: z.number().int().min(0).max(999).nullish(),
  numero_documento: z.string().max(60).nullish(),
  nosso_numero: z.string().max(60).nullish(),
  banco: z.string().max(10).nullish(),
  linha_digitavel: z.string().max(120).nullish(),
  codigo_barras: z.string().max(120).nullish(),
  emissao: dia.nullish(),
  vencimento: dia.nullish(),
  valor: z.number().int().min(0),
  situacao: z.enum(["emitido", "pago", "baixado", "cancelado"]),
  atualizado_em: z.string().nullish(),
});

export const TIPOS = ["cliente.upsert", "produto.upsert", "titulo.upsert", "pagamento.registrado", "pagamento.estornado", "titulo.cancelado", "boleto.upsert"] as const;
export type TipoEvento = (typeof TIPOS)[number];

export const eventoBase = z.object({
  id: z.string().min(3).max(200),
  tipo: z.string().max(60),
  origem: z.string().max(40),
  ocorrido_em: z.string().nullish(),
  dados: z.unknown(),
});
export type Evento = { id: string; tipo: TipoEvento; origem: string; ocorrido_em: string; dados: unknown };

export const loteSchema = z.object({ eventos: z.array(z.unknown()).max(MAX_LOTE) });

export type ClienteDados = z.output<typeof clienteDados>;
export type TituloDados = z.output<typeof tituloDados>;
export type PagamentoDados = z.output<typeof pagamentoDados>;

export type ResultadoEvento = { id: string; resultado: "ok" | "ignorado" | "erro"; mensagem?: string };

/** Formas de pagamento: contrato ⇄ DISK CHOPP. */
export const FORMA_PARA_CONTRATO: Record<string, string> = { pix: "pix", cash: "dinheiro", debit: "cartao", credit: "cartao", boleto: "boleto", transfer: "transferencia" };
export function formaLocal(f: string | null | undefined): "pix" | "cash" | "debit" | "credit" | "boleto" | "transfer" {
  switch ((f ?? "").toLowerCase()) {
    case "pix":
      return "pix";
    case "dinheiro":
      return "cash";
    case "cartao":
    case "credito":
      return "credit";
    case "debito":
      return "debit";
    case "transferencia":
      return "transfer";
    default:
      return "boleto";
  }
}

export const refLocal = {
  cliente: (id: string) => `${SIGLA}:cli:${id}`,
  titulo: (id: string) => `${SIGLA}:tit:${id}`,
  pagamento: (id: string) => `${SIGLA}:pag:${id}`,
  produto: (id: string) => `${SIGLA}:prod:${id}`,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** "diskchopp:tit:<uuid>" → uuid (só se a referência for nossa). */
export function idLocalDe(ref: string | null | undefined, tipo: "cli" | "tit" | "pag" | "prod"): string | null {
  if (!ref) return null;
  const m = ref.split(":");
  if (m.length !== 3 || m[0] !== SIGLA || m[1] !== tipo || !UUID.test(m[2])) return null;
  return m[2].toLowerCase();
}
