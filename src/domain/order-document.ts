/**
 * Regras compartilhadas do documento do pedido (Ordem de Serviço / Orçamento):
 * código, nome do arquivo e comparação de endereços. Usadas pelo PDF, pela tela e pelo download.
 */

export type DocAddress = {
  street?: string | null;
  number?: string | null;
  complement?: string | null;
  district?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
};

/** PED-AAAAMM-NNNNN (pedido) ou ORC-AAAAMM-NNNNN (rascunho/orçamento). */
export function orderCode(number: number, orderDate: string, draft: boolean): string {
  const ym = String(orderDate).slice(0, 7).replace("-", "");
  return `${draft ? "ORC" : "PED"}-${ym}-${String(number).padStart(5, "0")}`;
}

/** Nome do cliente para exibição: nome de exibição/fantasia; na falta, razão social ou nome completo. */
export function customerDisplayName(c: { name?: string | null; legalName?: string | null } | null | undefined): string {
  return (c?.name ?? "").trim() || (c?.legalName ?? "").trim() || "Cliente";
}

export type PdfVia = "cliente" | "jk";

const MAX_FILENAME = 120;

/** Remove caracteres incompatíveis com nomes de arquivo (Windows, Android, macOS), preservando acentos e espaços. */
export function sanitizeFilenamePart(s: string): string {
  return s
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "");
}

/**
 * "Pedido PED-202612-00001 - Nome do Cliente.pdf" (duas vias) ou com " - Via Cliente" / " - Via JK CHOPP".
 * Rascunho: "Orçamento ORC-…". O nome do cliente é encurtado se preciso; código e extensão nunca são cortados.
 */
export function orderPdfFilename(opts: { code: string; draft: boolean; customerName: string; via?: PdfVia | null }): string {
  const prefix = `${opts.draft ? "Orçamento" : "Pedido"} ${opts.code}`;
  const suffix = `${opts.via === "cliente" ? " - Via Cliente" : opts.via === "jk" ? " - Via JK CHOPP" : ""}.pdf`;
  let name = sanitizeFilenamePart(opts.customerName);
  const room = MAX_FILENAME - prefix.length - suffix.length - 3;
  if (name.length > room) name = name.slice(0, Math.max(0, room)).replace(/[\s.-]+$/, "");
  return name ? `${prefix} - ${name}${suffix}` : `${prefix}${suffix}`;
}

/** Versão só com ASCII (para o parâmetro `filename=` do Content-Disposition; o nome completo vai em `filename*`). */
export function asciiFilename(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");
}

/** Cabeçalho Content-Disposition com nome UTF-8 (RFC 6266/5987), aceito por navegadores de desktop e Android. */
export function contentDisposition(name: string, attachment: boolean): string {
  return `${attachment ? "attachment" : "inline"}; filename="${asciiFilename(name)}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

// ───────────────────────── Endereços ─────────────────────────

const STREET_ABBR: Record<string, string> = {
  r: "rua",
  av: "avenida",
  ave: "avenida",
  al: "alameda",
  trav: "travessa",
  tv: "travessa",
  rod: "rodovia",
  est: "estrada",
  pc: "praca",
  pca: "praca",
  praca: "praca",
  lgo: "largo",
  dr: "doutor",
  prof: "professor",
  sta: "santa",
  sto: "santo",
  sao: "sao",
};

function norm(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normStreet(s: string | null | undefined): string {
  return norm(s)
    .split(" ")
    .filter(Boolean)
    .map((w) => STREET_ABBR[w] ?? w)
    .join(" ");
}

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
const compact = (s: string | null | undefined) => norm(s).replace(/\s+/g, "");

/** Há endereço utilizável (logradouro e cidade, ou CEP com número). */
export function hasAddress(a: DocAddress | null | undefined): a is DocAddress {
  if (!a) return false;
  return Boolean((a.street?.trim() && (a.city?.trim() || digits(a.zip).length === 8)) || (digits(a.zip).length === 8 && a.number?.trim()));
}

/**
 * Mesmo endereço, ignorando acentos, pontuação, espaços, maiúsculas, abreviações comuns e máscara de CEP.
 * Número ou complemento diferentes tornam os endereços distintos. CEP só é comparado quando ambos têm CEP.
 */
export function sameAddress(a: DocAddress | null | undefined, b: DocAddress | null | undefined): boolean {
  if (!hasAddress(a) || !hasAddress(b)) return false;
  if (normStreet(a.street) !== normStreet(b.street)) return false;
  if (compact(a.number) !== compact(b.number)) return false;
  if (compact(a.complement) !== compact(b.complement)) return false;
  const za = digits(a.zip);
  const zb = digits(b.zip);
  if (za && zb && za !== zb) return false;
  if (norm(a.city) && norm(b.city) && norm(a.city) !== norm(b.city)) return false;
  if (norm(a.state) && norm(b.state) && norm(a.state) !== norm(b.state)) return false;
  if (norm(a.district) && norm(b.district) && norm(a.district) !== norm(b.district)) return false;
  return true;
}

export function formatZip(zip: string | null | undefined): string {
  const d = digits(zip);
  return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : (zip ?? "").trim();
}

/** "Rua X, 624, Sala 2 · Centro · Penápolis/SP · CEP 16300-057" */
export function addressText(a: DocAddress | null | undefined): string {
  if (!a) return "";
  const first = [a.street?.trim(), a.number?.trim(), a.complement?.trim()].filter(Boolean).join(", ");
  const cityUf = [a.city?.trim(), a.state?.trim()].filter(Boolean).join("/");
  const zip = formatZip(a.zip);
  return [first, a.district?.trim(), cityUf, zip ? `CEP ${zip}` : ""].filter(Boolean).join(" · ");
}
