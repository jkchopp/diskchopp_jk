/**
 * Importação de clientes por planilha (CSV). Lido no navegador e validado de
 * novo no servidor. Aceita o CSV do Excel em português (separador ";", UTF-8
 * ou Windows-1252) e cabeçalhos com ou sem acento.
 */

export const IMPORT_MAX_ROWS = 1000;

export interface ImportRow {
  /** Linha na planilha (cabeçalho = linha 1). */
  line: number;
  kind?: "fixed" | "event";
  name: string;
  legalName?: string;
  document?: string;
  phone?: string;
  email?: string;
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  city?: string;
  state?: string;
  zip?: string;
  contactName?: string;
  contactPhone?: string;
  serviceHours?: string;
  paymentTerms?: string;
  leadSource?: string;
  notes?: string;
  status?: "active" | "inactive" | "prospect";
}

type Field = Exclude<keyof ImportRow, "line" | "status"> | "status" | "reference" | "stateRegistration" | "ignore";

/** Colunas do modelo, na ordem em que aparecem. */
export const IMPORT_COLUMNS: { field: Field; label: string; example: string }[] = [
  { field: "kind", label: "Tipo", example: "Ponto fixo" },
  { field: "name", label: "Nome", example: "Bar do Exemplo" },
  { field: "legalName", label: "Razão social", example: "Bar do Exemplo Ltda" },
  { field: "document", label: "CPF/CNPJ", example: "" },
  { field: "phone", label: "Telefone", example: "(11) 99999-0000" },
  { field: "email", label: "E-mail", example: "contato@exemplo.com.br" },
  { field: "street", label: "Rua", example: "Rua das Flores" },
  { field: "number", label: "Número", example: "100" },
  { field: "complement", label: "Complemento", example: "" },
  { field: "district", label: "Bairro", example: "Centro" },
  { field: "city", label: "Cidade", example: "São Paulo" },
  { field: "state", label: "UF", example: "SP" },
  { field: "zip", label: "CEP", example: "01000-000" },
  { field: "contactName", label: "Contato", example: "João" },
  { field: "contactPhone", label: "Telefone do contato", example: "" },
  { field: "serviceHours", label: "Horário de atendimento", example: "Ter a dom, 17h às 23h" },
  { field: "paymentTerms", label: "Condição de pagamento", example: "Boleto 7 dias" },
  { field: "leadSource", label: "Origem", example: "" },
  { field: "notes", label: "Observações", example: "" },
];

/** Nomes de coluna aceitos (sem acento, minúsculos, só letras e números). */
const ALIASES: Record<string, Field> = {
  tipo: "kind",
  tipodecliente: "kind",
  categoria: "kind",
  categoriadecliente: "kind",
  nome: "name",
  nomefantasia: "name",
  fantasia: "name",
  cliente: "name",
  nomedocliente: "name",
  razaosocial: "legalName",
  razao: "legalName",
  nomerazaosocial: "legalName",
  razaosocialnome: "legalName",
  nomecompleto: "legalName",
  cpfcnpj: "document",
  cnpjcpf: "document",
  cnpj: "document",
  cpf: "document",
  documento: "document",
  doc: "document",
  telefone: "phone",
  fone: "phone",
  celular: "phone",
  whatsapp: "phone",
  telefonecelular: "phone",
  email: "email",
  rua: "street",
  logradouro: "street",
  endereco: "street",
  numero: "number",
  n: "number",
  no: "number",
  num: "number",
  complemento: "complement",
  bairro: "district",
  cidade: "city",
  municipio: "city",
  uf: "state",
  estado: "state",
  cep: "zip",
  contato: "contactName",
  nomedocontato: "contactName",
  responsavel: "contactName",
  telefonedocontato: "contactPhone",
  telefonecontato: "contactPhone",
  telefonedoresponsavel: "contactPhone",
  telefoneresponsavel: "contactPhone",
  referencia: "reference",
  pontodereferencia: "reference",
  inscricaoestadual: "stateRegistration",
  ie: "stateRegistration",
  status: "status",
  situacao: "status",
  // Colunas de exportação que não se aplicam a um cadastro novo.
  equipamentosfixosqtd: "ignore",
  precospersonalizadosqtd: "ignore",
  criadoem: "ignore",
  id: "ignore",
  horariodeatendimento: "serviceHours",
  horario: "serviceHours",
  horarios: "serviceHours",
  condicaodepagamento: "paymentTerms",
  condicaopagamento: "paymentTerms",
  pagamento: "paymentTerms",
  formadepagamento: "paymentTerms",
  origem: "leadSource",
  observacoes: "notes",
  observacao: "notes",
  obs: "notes",
};

export function normalizeHeader(h: string): string {
  return h
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Decodifica o arquivo: UTF-8 (com ou sem BOM); se não for UTF-8 válido, Windows-1252 (Excel). */
export function decodeCsv(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(u8);
  } catch {
    text = new TextDecoder("windows-1252").decode(u8);
  }
  return text.replace(/^\uFEFF/, "");
}

/** Separador mais provável na primeira linha: ";", "," ou tabulação. */
function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  let best = ";";
  let max = -1;
  for (const d of [";", ",", "\t"]) {
    let n = 0;
    let quoted = false;
    for (const ch of first) {
      if (ch === '"') quoted = !quoted;
      else if (ch === d && !quoted) n++;
    }
    if (n > max) {
      max = n;
      best = d;
    }
  }
  return best;
}

/** CSV (RFC 4180): aspas, aspas duplicadas e quebras de linha dentro de aspas. */
export function parseCsv(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function parseKind(v: string | undefined): "fixed" | "event" | undefined {
  const k = normalizeHeader(v ?? "");
  if (!k) return undefined;
  if (k.startsWith("fix") || k.startsWith("ponto")) return "fixed";
  if (k.startsWith("event") || k.startsWith("evento")) return "event";
  return undefined;
}

/** PF/PJ (pessoa física/jurídica): aceito na coluna "Tipo"; o servidor deduz pelo documento. */
export function isPersonType(v: string | undefined): boolean {
  const k = normalizeHeader(v ?? "");
  return k === "pf" || k === "pj" || k.startsWith("pessoafisica") || k.startsWith("pessoajuridica");
}

export function parseStatus(v: string | undefined): ImportRow["status"] {
  const k = normalizeHeader(v ?? "");
  if (k.startsWith("ativ")) return "active";
  if (k.startsWith("inativ")) return "inactive";
  if (k.startsWith("prospec") || k === "lead") return "prospect";
  return undefined;
}

/** O Excel apaga zeros à esquerda de CPF/CNPJ numéricos: devolve-os. */
export function fixDocument(v: string): string {
  const s = v.trim();
  if (/^\d+$/.test(s)) {
    if (s.length === 9 || s.length === 10) return s.padStart(11, "0");
    if (s.length === 12 || s.length === 13) return s.padStart(14, "0");
  }
  return s;
}

export interface ParsedImport {
  rows: ImportRow[];
  /** Colunas da planilha que não foram reconhecidas. */
  ignoredColumns: string[];
  /** Problemas que impedem a leitura (sem coluna Nome, arquivo vazio, linhas demais). */
  error?: string;
  /** Tipos inválidos encontrados (linha → valor). */
  badKinds: { line: number; value: string }[];
}

/** Converte a planilha em linhas de importação (ignora linhas totalmente vazias). */
export function readImport(text: string): ParsedImport {
  return readImportTable(parseCsv(text));
}

/** Mesmo que `readImport`, a partir de linhas já separadas (ex.: planilha .xlsx). */
export function readImportTable(table: string[][]): ParsedImport {
  const headerIdx = table.findIndex((r) => r.some((c) => c.trim() !== ""));
  if (headerIdx < 0) return { rows: [], ignoredColumns: [], badKinds: [], error: "O arquivo está vazio." };
  const header = table[headerIdx];
  const map: (Field | null)[] = header.map((h) => ALIASES[normalizeHeader(h)] ?? null);
  const ignoredColumns = header.filter((h, i) => h.trim() && !map[i]).map((h) => h.trim());
  if (!map.includes("name") && !map.includes("legalName")) {
    return { rows: [], ignoredColumns, badKinds: [], error: 'A planilha precisa de uma coluna "Nome" (ou "Razão social"). Use o modelo para conferir os cabeçalhos.' };
  }
  const rows: ImportRow[] = [];
  const badKinds: ParsedImport["badKinds"] = [];
  for (let i = headerIdx + 1; i < table.length; i++) {
    const cells = table[i];
    if (!cells.some((c) => c.trim() !== "")) continue;
    const r: ImportRow = { line: i + 1, name: "" };
    const extra: Partial<Record<"reference" | "stateRegistration" | "category", string>> = {};
    let kindRaw = "";
    cells.forEach((raw, ci) => {
      const f = map[ci];
      const v = raw.replace(/\s+/g, " ").trim();
      if (!f || !v || f === "ignore") return;
      if (f === "kind") {
        // "Tipo" pode trazer PF/PJ; "Categoria" traz ponto fixo/evento.
        if (isPersonType(v)) return;
        const k = parseKind(v);
        if (k) r.kind ??= k;
        else if (!kindRaw) kindRaw = v;
        return;
      }
      if (f === "status") {
        r.status ??= parseStatus(v);
        return;
      }
      if (f === "reference" || f === "stateRegistration") {
        extra[f] ??= v;
        return;
      }
      // Notas podem ter várias linhas: mantém as quebras.
      const val = f === "notes" ? raw.trim() : v;
      const prev = r[f];
      // Colunas repetidas (ex.: "Telefone" e "WhatsApp", "CPF" e "CNPJ"): fica a primeira preenchida.
      if (!prev) (r as unknown as Record<string, string>)[f] = f === "document" ? fixDocument(val) : f === "state" ? val.toUpperCase() : val;
    });
    if (!r.kind && kindRaw) {
      badKinds.push({ line: r.line, value: kindRaw });
      extra.category = kindRaw;
    }
    // Sem nome fantasia: usa o nome / razão social.
    if (!r.name && r.legalName) r.name = r.legalName;
    if (r.legalName && r.legalName === r.name) delete r.legalName;
    const notes = [
      r.notes,
      extra.reference && `Referência: ${extra.reference}`,
      extra.stateRegistration && `Inscrição estadual: ${extra.stateRegistration}`,
      extra.category && `Categoria na planilha: ${extra.category}`,
    ].filter(Boolean);
    if (notes.length) r.notes = notes.join("\n").slice(0, 2000);
    rows.push(r);
  }
  if (!rows.length) return { rows, ignoredColumns, badKinds, error: "Nenhum cliente encontrado na planilha." };
  if (rows.length > IMPORT_MAX_ROWS) {
    return { rows: [], ignoredColumns, badKinds, error: `A planilha tem ${rows.length} clientes. Importe no máximo ${IMPORT_MAX_ROWS} por vez.` };
  }
  return { rows, ignoredColumns, badKinds };
}

/** Modelo de planilha (separador ";", com BOM para o Excel abrir com acentos). */
export function importTemplateCsv(): string {
  const esc = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const head = IMPORT_COLUMNS.map((c) => esc(c.label)).join(";");
  const ex1 = IMPORT_COLUMNS.map((c) => esc(c.example)).join(";");
  const ex2 = IMPORT_COLUMNS.map((c) =>
    esc(
      ({ kind: "Evento", name: "Maria Souza", phone: "(11) 98888-0000", city: "São Paulo", state: "SP", leadSource: "Instagram" } as Partial<Record<Field, string>>)[c.field] ?? "",
    ),
  ).join(";");
  return `\uFEFF${head}\r\n${ex1}\r\n${ex2}\r\n`;
}
