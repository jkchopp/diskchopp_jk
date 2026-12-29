/**
 * Importação de pedidos exportados do Base44 (planilha com abas Pedidos, Itens,
 * Serviços e equipamentos e Pagamentos). Funções puras: leitura das abas,
 * conversão de valores e regras de correspondência de nomes.
 */
import { normalizeHeader } from "./customer-import";

export const ORDER_IMPORT_MAX = 3000;

export type B44Status = "confirmed" | "delivered" | "picked_up" | "cancelled";
export type B44Method = "pix" | "cash" | "debit" | "credit" | "boleto" | "transfer";
export type B44Modality = "sale" | "consignment" | "bonus";

export interface B44Order {
  line: number;
  code: string;
  number: number | null;
  orderDate: string;
  createdDate: string | null;
  deliveryDate: string | null;
  deliveryTime: string | null;
  client: string;
  clientType: string;
  status: B44Status;
  statusLabel: string;
  method: B44Method | null;
  methodLabel: string;
  totalCents: number;
  dueCents: number;
  paidCents: number;
  boleto: { days: number | null; issueDate: string | null; dueDate: string | null; code: string } | null;
  scheduled: boolean;
  notes: string;
  /** Endereço de entrega (= local do evento) informado na planilha; null = usar o do cadastro. */
  deliveryAddress: ImportAddress | null;
  pickupDate: string | null;
  pickupTime: string | null;
}

export interface ImportAddress {
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  state: string;
  zip: string;
}

/**
 * "Rua Bandeirantes 711, Centro — Birigui/SP" → partes do endereço.
 * Aceita também "Rua X, 711 - Bairro - Cidade/UF" e endereço só com a rua.
 */
export function parseAddressText(v: string): ImportAddress | null {
  const t = clean(v);
  if (!t || /^n[aã]o informad/i.test(t)) return null;
  const out: ImportAddress = { street: "", number: "", complement: "", district: "", city: "", state: "", zip: "" };
  let rest = t;
  const zip = /\b(\d{5})-?(\d{3})\b/.exec(rest);
  if (zip) {
    out.zip = `${zip[1]}-${zip[2]}`;
    rest = rest.replace(zip[0], "").replace(/\bCEP\b:?/i, "");
  }
  const parts = rest.split(/\s+[—–-]\s+/).map((x) => x.trim()).filter(Boolean);
  const cityUf = parts.length > 1 ? /^(.+?)\s*[\/,-]\s*([A-Za-z]{2})$/.exec(parts[parts.length - 1]) : null;
  if (cityUf) {
    out.city = cityUf[1].trim();
    out.state = cityUf[2].toUpperCase();
    parts.pop();
  }
  const left = parts.join(", ").split(",").map((x) => x.trim()).filter(Boolean);
  const first = left.shift() ?? "";
  const num = /^(.*?\D)\s*,?\s*(\d+[A-Za-z]?|s\/?n)$/i.exec(first);
  if (num) {
    out.street = num[1].trim();
    out.number = num[2];
  } else {
    out.street = first;
    if (left[0] && /^(\d+[A-Za-z]?|s\/?n)$/i.test(left[0])) out.number = left.shift()!;
  }
  if (left.length) out.district = left.shift()!;
  if (left.length) out.complement = left.join(", ");
  return out.street || out.city ? out : null;
}

export interface B44Item {
  line: number;
  code: string;
  product: string;
  brand: string;
  style: string;
  liters: number;
  quantity: number;
  unitCents: number;
  discountCents: number;
  additionCents: number;
  lineCents: number;
  modality: B44Modality;
  /** Item avulso (refrigerante, gás, chopeira...): entra como acréscimo do pedido. */
  loose: boolean;
  consumed: boolean;
  notes: string;
}

export interface B44Service {
  line: number;
  code: string;
  description: string;
  quantity: number;
  unitCents: number;
  totalCents: number;
}

export interface B44Payment {
  line: number;
  code: string;
  date: string;
  reversal: boolean;
  amountCents: number;
  method: B44Method | null;
  notes: string;
}

export interface Base44Workbook {
  orders: B44Order[];
  items: B44Item[];
  services: B44Service[];
  payments: B44Payment[];
  /** Problemas de leitura (linha e motivo). */
  errors: { sheet: string; line: number; code: string; message: string }[];
}

export interface SheetInput {
  name: string;
  rows: string[][];
}

// ───────────────────────── Conversões ─────────────────────────

const clean = (v: unknown) => String(v ?? "").trim();

/** Texto sem acentos, minúsculo, só letras/números separados por espaço. */
export function normName(s: string): string {
  return clean(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Valor em centavos: aceita 279.9999 (planilha), 1.234,56 e R$ 1.234,56. */
export function parseMoneyCents(v: string): number | null {
  let s = clean(v).replace(/R\$\s*/i, "").replace(/\s/g, "");
  if (!s) return null;
  if (/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(s)) return Math.round(Number(s) * 100);
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export function parseNumber(v: string): number | null {
  const s = clean(v).replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Data e hora: "2026-12-01 10:00", "01/12/2026 10:00" ou número de série do Excel. */
export function parseDateTime(v: string): { date: string; time: string | null } | null {
  const s = clean(v);
  if (!s) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(s);
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${pad(Number(m[4]))}:${m[5]}` : null };
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(s);
  if (m) return { date: `${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`, time: m[4] ? `${pad(Number(m[4]))}:${m[5]}` : null };
  if (/^\d+(\.\d+)?$/.test(s)) {
    const serial = Number(s);
    if (serial < 20000 || serial > 80000) return null;
    const ms = Math.round((serial - 25569) * 86400000);
    const d = new Date(ms);
    const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    const hasTime = serial % 1 !== 0;
    return { date, time: hasTime ? `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : null };
  }
  return null;
}

export function parseStatus(v: string): B44Status | null {
  const k = normName(v);
  if (/^confirmad/.test(k) || k === "agendado" || k === "em preparo" || k === "pendente") return "confirmed";
  if (/^entregue/.test(k) || k === "em rota" || k === "saiu para entrega") return "delivered";
  if (/^recolhid/.test(k) || /^finalizad/.test(k) || /^concluid/.test(k)) return "picked_up";
  if (/^cancelad/.test(k)) return "cancelled";
  return null;
}

export const STATUS_LABEL: Record<B44Status, string> = {
  confirmed: "Confirmado",
  delivered: "Entregue",
  picked_up: "Recolhido",
  cancelled: "Cancelado",
};

export function parseMethod(v: string): B44Method | null {
  const k = normName(v);
  if (!k) return null;
  if (k.includes("pix")) return "pix";
  if (k.includes("boleto")) return "boleto";
  if (k.includes("dinheiro") || k.includes("especie")) return "cash";
  if (k.includes("debito")) return "debit";
  if (k.includes("credito") || k.includes("cartao")) return "credit";
  if (k.includes("transfer") || k.includes("ted") || k.includes("doc")) return "transfer";
  return null;
}

export function parseModality(v: string): B44Modality | null {
  const k = normName(v);
  if (/^vend/.test(k) || k === "") return "sale";
  if (/^consig/.test(k)) return "consignment";
  if (/^bonif/.test(k) || k === "brinde" || k === "cortesia") return "bonus";
  return null;
}

const yes = (v: string) => /^(sim|s|yes|true|verdadeiro|1)$/i.test(clean(v));

/**
 * Número sequencial do código "PED-202612-00525" → 525. Códigos antigos sem o
 * mês ("PED-996567") não têm número sequencial: o pedido recebe o próximo número
 * do Disk Chopp (senão a numeração dos pedidos novos pularia para 996 mil).
 */
export function codeNumber(code: string): number | null {
  const c = clean(code);
  const m = /\d{6}\D+(\d{1,6})\s*$/.exec(c) ?? /(?:^|\D)(\d{1,5})\s*$/.exec(c);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 && n < 2_000_000_000 ? n : null;
}

// ───────────────────────── Leitura das abas ─────────────────────────

type Getter = (field: string) => string;

function table(sheet: SheetInput | undefined, aliases: Record<string, string>): { line: number; get: Getter }[] {
  if (!sheet) return [];
  const rows = sheet.rows;
  const headerIdx = rows.findIndex((r) => r.some((c) => clean(c)));
  if (headerIdx < 0) return [];
  const map = new Map<string, number>();
  rows[headerIdx].forEach((h, i) => {
    // "Valor unitário (R$)" = "Valor unitário".
    const f = aliases[normalizeHeader(h.replace(/\(\s*R\$\s*\)/gi, ""))];
    if (f && !map.has(f)) map.set(f, i);
  });
  const out: { line: number; get: Getter }[] = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    if (!r.some((c) => clean(c))) continue;
    out.push({ line: i + 1, get: (f) => clean(r[map.get(f) ?? -1]) });
  }
  return out;
}

const ORDER_ALIASES: Record<string, string> = {
  enderecodeentrega: "deliveryAddress",
  enderecodoevento: "deliveryAddress",
  localdeentrega: "deliveryAddress",
  localdoevento: "deliveryAddress",
  recolha: "pickup",
  datadarecolha: "pickup",
  recolhaprevista: "pickup",
  ndopedido: "code",
  numerodopedido: "code",
  pedido: "code",
  codigo: "code",
  datadopedido: "orderDate",
  datadecriacao: "createdDate",
  criadoem: "createdDate",
  datadeentrega: "deliveryDate",
  entrega: "deliveryDate",
  cliente: "client",
  nomedocliente: "client",
  tipodecliente: "clientType",
  statusdopedido: "status",
  status: "status",
  statusdopagamento: "paymentStatus",
  formadepagamento: "method",
  valortotal: "total",
  valorliquidoapagar: "due",
  valorliquido: "due",
  japago: "paid",
  valorpago: "paid",
  pendente: "pending",
  boletodias: "boletoDays",
  boletoemissao: "boletoIssue",
  boletovencimento: "boletoDue",
  boletocodigo: "boletoCode",
  agendado: "scheduled",
  observacoesinternas: "notes",
  observacoes: "notes",
};

const ITEM_ALIASES: Record<string, string> = {
  ndopedido: "code",
  numerodopedido: "code",
  pedido: "code",
  produto: "product",
  marca: "brand",
  estilo: "style",
  tamanhol: "liters",
  volumedobarrill: "liters",
  volumedobarril: "liters",
  volumel: "liters",
  tamanho: "liters",
  litragem: "liters",
  litros: "liters",
  unidade: "unitKind",
  quantidade: "quantity",
  qtd: "quantity",
  precounitario: "unitPrice",
  valorunitario: "unitPrice",
  desconto: "discount",
  acrescimo: "addition",
  valordoitem: "lineTotal",
  totaldoitem: "lineTotal",
  tipodoitem: "modality",
  modalidade: "modality",
  avulso: "loose",
  consignacaostatus: "consStatus",
  consumidosqtd: "consumed",
  observacaodoitem: "notes",
};

const SERVICE_ALIASES: Record<string, string> = {
  ndopedido: "code",
  numerodopedido: "code",
  pedido: "code",
  descricao: "description",
  servico: "description",
  quantidade: "quantity",
  valorunitario: "unitPrice",
  valortotal: "total",
};

const PAYMENT_ALIASES: Record<string, string> = {
  ndopedido: "code",
  numerodopedido: "code",
  pedido: "code",
  datadopagamento: "date",
  data: "date",
  tipo: "kind",
  valor: "amount",
  forma: "method",
  formadepagamento: "method",
  observacao: "notes",
};

function findSheet(sheets: SheetInput[], test: (k: string) => boolean): SheetInput | undefined {
  return sheets.find((s) => test(normalizeHeader(s.name)));
}

/** Tabela única com colunas de pedido (cliente, status) e de item (produto) na mesma linha. */
export function isCombined(sheet: SheetInput): boolean {
  const header = (sheet.rows.find((r) => r.some((c) => clean(c))) ?? []).map((h) => normalizeHeader(h));
  const has = (aliases: Record<string, string>, field: string) => header.some((h) => aliases[h] === field);
  return has(ORDER_ALIASES, "code") && has(ORDER_ALIASES, "client") && has(ORDER_ALIASES, "status") && has(ITEM_ALIASES, "product");
}

export function parseBase44Workbook(sheets: SheetInput[]): Base44Workbook {
  const errors: Base44Workbook["errors"] = [];
  let pSheet = findSheet(sheets, (k) => k === "pedidos") ?? findSheet(sheets, (k) => k.startsWith("pedido"));
  let iSheet = findSheet(sheets, (k) => k === "itens" || k.startsWith("itens"));
  // Planilha única (CSV de itens com os dados do pedido em cada linha): a mesma tabela serve de Pedidos e Itens.
  const combinada = sheets.length === 1 && isCombined(sheets[0]);
  if (combinada) {
    pSheet = sheets[0];
    iSheet = sheets[0];
  }
  const sSheet = findSheet(sheets, (k) => k.startsWith("servic"));
  const gSheet = findSheet(sheets, (k) => k.startsWith("pagament"));

  const orders: B44Order[] = [];
  const seen = new Map<string, number>();
  for (const { line, get } of table(pSheet, ORDER_ALIASES)) {
    const code = get("code");
    const fail = (message: string) => errors.push({ sheet: "Pedidos", line, code, message });
    if (!code) {
      fail("Sem número do pedido");
      continue;
    }
    if (seen.has(code)) {
      if (!combinada) fail(`Pedido repetido na planilha (igual à linha ${seen.get(code)})`);
      continue;
    }
    seen.set(code, line);
    const status = parseStatus(get("status"));
    if (!status) {
      fail(`Status do pedido não reconhecido: "${get("status")}"`);
      continue;
    }
    const od = parseDateTime(get("orderDate")) ?? parseDateTime(get("createdDate"));
    if (!od) {
      fail("Data do pedido inválida");
      continue;
    }
    const dd = parseDateTime(get("deliveryDate"));
    const client = get("client");
    if (!client) {
      fail("Pedido sem cliente");
      continue;
    }
    const total = parseMoneyCents(get("total")) ?? 0;
    const due = parseMoneyCents(get("due")) ?? total;
    const bCode = get("boletoCode");
    const bDue = parseDateTime(get("boletoDue"))?.date ?? null;
    const bIssue = parseDateTime(get("boletoIssue"))?.date ?? null;
    const bDays = parseNumber(get("boletoDays"));
    orders.push({
      line,
      code,
      number: codeNumber(code),
      orderDate: od.date,
      createdDate: parseDateTime(get("createdDate"))?.date ?? null,
      deliveryDate: dd?.date ?? null,
      deliveryTime: dd?.time && dd.time !== "00:00" ? dd.time : null,
      client,
      clientType: get("clientType"),
      status,
      statusLabel: get("status"),
      method: parseMethod(get("method")),
      methodLabel: get("method"),
      totalCents: total,
      dueCents: Math.max(0, due),
      paidCents: Math.max(0, parseMoneyCents(get("paid")) ?? 0),
      boleto: bCode || bDue || bIssue ? { days: bDays === null ? null : Math.round(bDays), issueDate: bIssue, dueDate: bDue, code: bCode } : null,
      scheduled: yes(get("scheduled")),
      notes: get("notes"),
      deliveryAddress: parseAddressText(get("deliveryAddress")),
      pickupDate: parseDateTime(get("pickup"))?.date ?? null,
      pickupTime: (() => {
        const t = parseDateTime(get("pickup"))?.time;
        return t && t !== "00:00" ? t : null;
      })(),
    });
  }

  const items: B44Item[] = [];
  for (const { line, get } of table(iSheet, ITEM_ALIASES)) {
    const code = get("code");
    const fail = (message: string) => errors.push({ sheet: "Itens", line, code, message });
    const product = get("product");
    if (!code || !product) {
      if (code || product) fail("Item sem pedido ou sem produto");
      continue;
    }
    const modality = parseModality(get("modality"));
    if (!modality) {
      fail(`Tipo do item não reconhecido: "${get("modality")}"`);
      continue;
    }
    const quantity = parseNumber(get("quantity")) ?? 1;
    if (!(quantity > 0) || !Number.isInteger(quantity)) {
      fail("Quantidade inválida");
      continue;
    }
    const liters = Math.round(parseNumber(get("liters")) ?? 0);
    const unitKind = normName(get("unitKind"));
    const loose = yes(get("loose")) || liters <= 0 || (unitKind !== "" && !unitKind.startsWith("barri"));
    const unitCents = parseMoneyCents(get("unitPrice")) ?? 0;
    const discountCents = parseMoneyCents(get("discount")) ?? 0;
    const additionCents = parseMoneyCents(get("addition")) ?? 0;
    const lineCents = parseMoneyCents(get("lineTotal")) ?? unitCents * quantity + additionCents - discountCents;
    const consumed = modality === "consignment" && (/^consumid/.test(normName(get("consStatus"))) || (parseNumber(get("consumed")) ?? 0) >= quantity);
    items.push({
      line,
      code,
      product,
      brand: get("brand"),
      style: get("style"),
      liters: loose ? 0 : liters,
      quantity,
      unitCents,
      discountCents,
      additionCents,
      lineCents,
      modality,
      loose,
      consumed,
      notes: get("notes"),
    });
  }

  const services: B44Service[] = [];
  for (const { line, get } of table(sSheet, SERVICE_ALIASES)) {
    const code = get("code");
    const description = get("description");
    if (!code || !description) continue;
    const quantity = Math.max(1, Math.round(parseNumber(get("quantity")) ?? 1));
    const total = parseMoneyCents(get("total"));
    const unit = parseMoneyCents(get("unitPrice")) ?? (total !== null ? Math.round(total / quantity) : 0);
    services.push({ line, code, description, quantity, unitCents: unit, totalCents: total ?? unit * quantity });
  }

  const payments: B44Payment[] = [];
  for (const { line, get } of table(gSheet, PAYMENT_ALIASES)) {
    const code = get("code");
    const fail = (message: string) => errors.push({ sheet: "Pagamentos", line, code, message });
    if (!code) continue;
    const amount = parseMoneyCents(get("amount"));
    const date = parseDateTime(get("date"))?.date;
    if (!amount || !date) {
      fail("Pagamento sem valor ou sem data");
      continue;
    }
    const reversal = /^estorn/.test(normName(get("kind"))) || amount < 0;
    payments.push({ line, code, date, reversal, amountCents: Math.abs(amount), method: parseMethod(get("method")), notes: get("notes") });
  }

  if (combinada) {
    // Sem colunas de total: o valor do pedido é a soma das vendas (consignado só conta se já consumido).
    for (const o of orders) {
      if (o.totalCents > 0) continue;
      const due = items.filter((i) => i.code === o.code && (i.modality === "sale" || (i.modality === "consignment" && i.consumed))).reduce((t, i) => t + i.lineCents, 0);
      o.totalCents = due;
      o.dueCents = due;
    }
  }

  if (!pSheet) errors.push({ sheet: "Pedidos", line: 0, code: "", message: "A planilha não tem a aba \"Pedidos\"." });
  else if (!iSheet) errors.push({ sheet: "Itens", line: 0, code: "", message: "A planilha não tem a aba \"Itens\" (produtos de cada pedido)." });
  return { orders, items, services, payments, errors };
}

// ───────────────────────── Correspondência de nomes ─────────────────────────

/** Chaves de busca de um nome: completo, sem trechos entre parênteses e o conteúdo dos parênteses. */
export function nameKeys(name: string): string[] {
  const keys = new Set<string>();
  const full = normName(name);
  if (full) keys.add(full);
  const outside = normName(name.replace(/\([^)]*\)/g, " "));
  if (outside) keys.add(outside);
  for (const m of name.matchAll(/\(([^)]*)\)/g)) {
    const inner = normName(m[1]);
    if (inner && inner !== "sets") keys.add(inner);
  }
  return [...keys];
}

const STOPWORDS = new Set(["dos", "das", "des", "sets", "ltda", "eireli", "epp", "com", "comercio", "the"]);
const words = (s: string) => new Set(normName(s).split(" ").filter((w) => w.length > 2 && !STOPWORDS.has(w)));

/** Semelhança por palavras (0..1), ignorando palavras curtas e genéricas. */
export function nameSimilarity(a: string, b: string): number {
  const ta = words(a);
  const tb = words(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const w of ta) if (tb.has(w)) inter++;
  return inter / Math.max(ta.size, tb.size);
}

export interface CustomerRef {
  id: string;
  name: string;
  legalName: string;
}

export interface CustomerMatch {
  /** Um só cadastro correspondente. */
  id: string | null;
  /** Cadastros possíveis (vários com o mesmo nome, ou parecidos). */
  candidates: string[];
  how: "exact" | "partial" | "ambiguous" | "similar" | "none";
}

export function buildCustomerIndex(customers: CustomerRef[]) {
  const exact = new Map<string, Set<string>>();
  const partial = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, id: string) => {
    if (!k) return;
    if (!m.has(k)) m.set(k, new Set());
    m.get(k)!.add(id);
  };
  for (const c of customers) {
    for (const n of [c.name, c.legalName]) {
      if (!n) continue;
      const [full, ...rest] = nameKeys(n);
      add(exact, full, c.id);
      for (const k of rest) add(partial, k, c.id);
    }
  }
  return { exact, partial, customers };
}

export function matchCustomer(client: string, index: ReturnType<typeof buildCustomerIndex>): CustomerMatch {
  const keys = nameKeys(client);
  const pick = (ids: Set<string> | undefined, how: CustomerMatch["how"]): CustomerMatch | null => {
    if (!ids || ids.size === 0) return null;
    const list = [...ids];
    return list.length === 1 ? { id: list[0], candidates: list, how } : { id: null, candidates: list, how: "ambiguous" };
  };
  const full = keys[0] ?? "";
  const r = pick(index.exact.get(full), "exact");
  if (r) return r;
  for (const k of keys) {
    const p = pick(index.exact.get(k), "partial") ?? pick(index.partial.get(k), "partial");
    if (p) return p;
  }
  // Todas as palavras do nome da planilha aparecem em um único cadastro (ex.: "AUTOPECAS" → "AUTOPECAS EXEMPLO").
  const tw = words(client);
  if (tw.size) {
    const sup = index.customers.filter((c) => [c.name, c.legalName].some((n) => n && [...tw].every((w) => words(n).has(w))));
    if (sup.length === 1) return { id: sup[0].id, candidates: [sup[0].id], how: "partial" };
  }
  const scored = index.customers
    .map((c) => ({ id: c.id, s: Math.max(nameSimilarity(client, c.name), c.legalName ? nameSimilarity(client, c.legalName) : 0) }))
    .filter((x) => x.s >= 0.5)
    .sort((a, b) => b.s - a.s)
    .slice(0, 5);
  return scored.length ? { id: null, candidates: scored.map((x) => x.id), how: "similar" } : { id: null, candidates: [], how: "none" };
}

/** Nome do produto para comparação: sem acentos e sem "JK"/"VINHO". */
export function productKey(name: string): string {
  return normName(name)
    .split(" ")
    .filter((w) => w !== "jk" && w !== "vinho" && w !== "chopp" && w !== "chope")
    .join(" ");
}

export function matchProduct<T extends { name: string; brand: string }>(item: { product: string; brand: string }, products: T[]): T | null {
  const n = normName(item.product);
  const exact = products.filter((p) => normName(p.name) === n);
  if (exact.length === 1) return exact[0];
  const key = productKey(item.product);
  const byKey = products.filter((p) => productKey(p.name) === key);
  if (byKey.length === 1) return byKey[0];
  if (byKey.length > 1) {
    const b = normName(item.brand);
    return byKey.find((p) => normName(p.brand) === b) ?? byKey[0];
  }
  return null;
}
