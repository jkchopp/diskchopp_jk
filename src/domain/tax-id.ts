/**
 * Documentos fiscais brasileiros (CPF e CNPJ numérico ou alfanumérico).
 *
 * Normalização: maiúsculas, sem ".", "/", "-" e espaços; zeros à esquerda são
 * preservados (o documento é sempre texto, nunca número). Qualquer outro
 * caractere torna o documento inválido.
 *
 * CNPJ alfanumérico (Receita Federal, a partir de jul/2026): 12 posições
 * [0-9A-Z] + 2 dígitos verificadores numéricos. Cada caractere vale
 * (código ASCII − 48); pesos 2..9 da direita para a esquerda; módulo 11.
 * Para CNPJs só com números o cálculo coincide com o tradicional.
 */

export type TaxIdKind = "cnpj" | "cpf";

const SEPARATORS = /[.\/\-\s]/g;

export interface NormalizedTaxId {
  /** Valor normalizado (maiúsculas, sem formatação). */
  value: string;
  /** Contém caractere fora de [0-9A-Z] após remover a formatação aceita. */
  invalidChars: boolean;
}

export function normalizeTaxId(raw: string | null | undefined): NormalizedTaxId {
  const value = (raw ?? "").toUpperCase().replace(SEPARATORS, "");
  return { value, invalidChars: /[^0-9A-Z]/.test(value) };
}

/** Remove a formatação aceita; mantém caracteres inválidos para que a validação os rejeite. */
export function cleanTaxId(raw: string | null | undefined): string {
  return normalizeTaxId(raw).value;
}

function charValue(c: string): number {
  return c.charCodeAt(0) - 48;
}

function cnpjCheckDigit(base: string): number {
  let sum = 0;
  let weight = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    sum += charValue(base[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const r = sum % 11;
  return r < 2 ? 0 : 11 - r;
}

export function isValidCnpj(raw: string | null | undefined): boolean {
  const { value, invalidChars } = normalizeTaxId(raw);
  if (invalidChars || !/^[0-9A-Z]{12}[0-9]{2}$/.test(value)) return false;
  if (/^(\d)\1{13}$/.test(value)) return false;
  const base = value.slice(0, 12);
  const d1 = cnpjCheckDigit(base);
  const d2 = cnpjCheckDigit(base + d1);
  return value.endsWith(`${d1}${d2}`);
}

export function isValidCpf(raw: string | null | undefined): boolean {
  const { value, invalidChars } = normalizeTaxId(raw);
  if (invalidChars || !/^\d{11}$/.test(value) || /^(\d)\1{10}$/.test(value)) return false;
  const calc = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(value[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(value[9]) && calc(10) === Number(value[10]);
}

/** Tipo provável pelo tamanho/formato (não garante validade). */
export function taxIdKind(raw: string | null | undefined): TaxIdKind | null {
  const { value, invalidChars } = normalizeTaxId(raw);
  if (invalidChars) return null;
  if (value.length === 14) return "cnpj";
  if (value.length === 11 && /^\d+$/.test(value)) return "cpf";
  return null;
}

export function formatCnpj(raw: string | null | undefined): string {
  const v = cleanTaxId(raw);
  if (v.length !== 14) return raw ?? "";
  return `${v.slice(0, 2)}.${v.slice(2, 5)}.${v.slice(5, 8)}/${v.slice(8, 12)}-${v.slice(12)}`;
}

export function formatCpf(raw: string | null | undefined): string {
  const v = cleanTaxId(raw);
  if (v.length !== 11) return raw ?? "";
  return `${v.slice(0, 3)}.${v.slice(3, 6)}.${v.slice(6, 9)}-${v.slice(9)}`;
}

/** Formata para exibição (listas, fichas, PDFs). Valores desconhecidos voltam como estão. */
export function formatTaxId(raw: string | null | undefined): string {
  const kind = taxIdKind(raw);
  if (kind === "cnpj") return formatCnpj(raw);
  if (kind === "cpf") return formatCpf(raw);
  return raw ?? "";
}

/**
 * Máscara progressiva para digitação: aceita letras nas 12 primeiras posições
 * do CNPJ, apenas dígitos nas verificadoras. Sem `kind`, decide pelo conteúdo.
 */
export function maskTaxIdInput(raw: string, kind?: TaxIdKind | null): string {
  const v = normalizeTaxId(raw).value.replace(/[^0-9A-Z]/g, "");
  const isCnpj = kind === "cnpj" || (kind !== "cpf" && (v.length > 11 || /[A-Z]/.test(v)));
  if (!isCnpj) {
    const d = v.replace(/\D/g, "").slice(0, 11);
    return d.replace(/^(\d{3})(\d)/, "$1.$2").replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3").replace(/\.(\d{3})(\d)/, ".$1-$2");
  }
  let s = v.slice(0, 12) + v.slice(12, 14).replace(/\D/g, "");
  s = s.slice(0, 14);
  const parts = [s.slice(0, 2), s.slice(2, 5), s.slice(5, 8), s.slice(8, 12), s.slice(12, 14)];
  let out = parts[0];
  if (parts[1]) out += `.${parts[1]}`;
  if (parts[2]) out += `.${parts[2]}`;
  if (parts[3]) out += `/${parts[3]}`;
  if (parts[4]) out += `-${parts[4]}`;
  return out;
}

export type TaxIdCheck =
  | { ok: true; kind: TaxIdKind; value: string }
  | { ok: false; reason: "empty" | "chars" | "length" | "check_digit"; message: string };

/** Validação completa com mensagem para o campo. `expect` restringe o tipo aceito. */
export function checkTaxId(raw: string | null | undefined, expect?: TaxIdKind): TaxIdCheck {
  const { value, invalidChars } = normalizeTaxId(raw);
  if (!value) return { ok: false, reason: "empty", message: "Informe o documento" };
  if (invalidChars) return { ok: false, reason: "chars", message: "Use apenas números, letras (CNPJ alfanumérico) e a pontuação . / -" };
  const kind = expect ?? (value.length === 11 && /^\d+$/.test(value) ? "cpf" : "cnpj");
  if (kind === "cpf") {
    if (!/^\d{11}$/.test(value)) return { ok: false, reason: "length", message: "CPF deve ter 11 dígitos" };
    return isValidCpf(value) ? { ok: true, kind, value } : { ok: false, reason: "check_digit", message: "CPF inválido (dígito verificador)" };
  }
  if (value.length !== 14) return { ok: false, reason: "length", message: "CNPJ deve ter 14 caracteres" };
  if (!/^[0-9A-Z]{12}\d{2}$/.test(value)) return { ok: false, reason: "chars", message: "Os dois últimos caracteres do CNPJ devem ser números" };
  return isValidCnpj(value) ? { ok: true, kind, value } : { ok: false, reason: "check_digit", message: "CNPJ inválido (dígito verificador)" };
}

/** Gera dígitos verificadores (uso em testes e dados fictícios). */
export function withCnpjCheckDigits(base12: string): string {
  const base = cleanTaxId(base12);
  const d1 = cnpjCheckDigit(base);
  return base + d1 + cnpjCheckDigit(base + d1);
}
