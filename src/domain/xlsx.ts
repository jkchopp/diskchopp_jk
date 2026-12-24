/**
 * Leitura mínima de planilhas .xlsx (primeira aba) sem dependências: o arquivo
 * é um ZIP com XML. Usa DecompressionStream (navegador e Node 18+). Só valores:
 * fórmulas viram o último resultado salvo; formatação é ignorada.
 */

const XLSX_MAX_UNZIPPED = 30_000_000;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

interface ZipEntry {
  name: string;
  method: number;
  compSize: number;
  size: number;
  offset: number;
}

function zipEntries(u8: Uint8Array): Map<string, ZipEntry> {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  // Fim do diretório central: assinatura 0x06054b50 nos últimos 64 KB.
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65_557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, ZipEntry>();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("zip");
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const offset = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    out.set(name, { name, method, compSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function readEntry(u8: Uint8Array, e: ZipEntry): Promise<string> {
  if (e.size > XLSX_MAX_UNZIPPED) throw new Error("grande");
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const start = e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true);
  const raw = u8.subarray(start, start + e.compSize);
  const data = e.method === 0 ? raw : e.method === 8 ? await inflateRaw(raw) : null;
  if (!data) throw new Error("zip");
  return new TextDecoder("utf-8").decode(data);
}

const unescapeXml = (s: string) =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "amp") return "&";
    if (k === "quot") return '"';
    if (k === "apos") return "'";
    return String.fromCodePoint(k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
  });

/** Junta os textos <t> de um trecho (texto com formatação vem em vários <r><t>). */
const texts = (xml: string) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)].map((m) => unescapeXml(m[1] ?? "")).join("");

const attr = (attrs: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1];

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export interface XlsxSheet {
  name: string;
  rows: string[][];
}

/** Lê todas as abas de um .xlsx, na ordem do arquivo (linha 1 da planilha = índice 0). */
export async function readXlsxSheets(bytes: ArrayBuffer | Uint8Array): Promise<XlsxSheet[]> {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const entries = zipEntries(u8);
  const get = async (name: string) => {
    const e = entries.get(name);
    return e ? readEntry(u8, e) : null;
  };
  const wb = await get("xl/workbook.xml");
  const rels = await get("xl/_rels/workbook.xml.rels");
  const relList = rels ? [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => m[1]) : [];
  const defs = wb ? [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m) => m[1]) : [];
  const paths: { name: string; path: string }[] = [];
  defs.forEach((d, i) => {
    const rid = attr(d, "r:id");
    const rel = rid ? relList.find((a) => attr(a, "Id") === rid) : undefined;
    const target = rel ? attr(rel, "Target") : undefined;
    const path = target ? (target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`) : `xl/worksheets/sheet${i + 1}.xml`;
    paths.push({ name: unescapeXml(attr(d, "name") ?? `Planilha${i + 1}`), path });
  });
  if (paths.length === 0) paths.push({ name: "Planilha1", path: "xl/worksheets/sheet1.xml" });
  const ssXml = await get("xl/sharedStrings.xml");
  const shared = ssXml ? [...ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1])) : [];
  const out: XlsxSheet[] = [];
  for (const p of paths) {
    const sheet = await get(p.path);
    if (sheet) out.push({ name: p.name, rows: parseSheet(sheet, shared) });
  }
  if (out.length === 0) throw new Error("aba");
  return out;
}

/** Converte a primeira aba de um .xlsx em linhas de texto (linha 1 da planilha = índice 0). */
export async function readXlsx(bytes: ArrayBuffer | Uint8Array): Promise<string[][]> {
  return (await readXlsxSheets(bytes))[0].rows;
}

function parseSheet(sheet: string, shared: string[]): string[][] {
  const table: string[][] = [];
  let next = 0;
  for (const rm of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rAttr = attr(rm[1], "r");
    const idx = rAttr ? Number(rAttr) - 1 : next;
    next = idx + 1;
    const row: string[] = [];
    let col = 0;
    for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = cm[1];
      const ref = attr(a, "r");
      const ci = ref ? colIndex(ref) : col;
      col = ci + 1;
      const inner = cm[2] ?? "";
      const t = attr(a, "t");
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let val = "";
      if (t === "s") val = shared[Number(v)] ?? "";
      else if (t === "inlineStr") val = texts(inner);
      else if (t === "b") val = v === "1" ? "VERDADEIRO" : "FALSO";
      else if (v !== undefined) {
        val = unescapeXml(v);
        // Números grandes (telefone, CNPJ) podem vir em notação científica.
        if (!t && /e[+-]?\d+$/i.test(val) && Number.isInteger(Number(val))) val = BigInt(Number(val)).toString();
      }
      row[ci] = val;
    }
    for (let i = 0; i < row.length; i++) row[i] ??= "";
    table[idx] = row;
  }
  for (let i = 0; i < table.length; i++) table[i] ??= [];
  return table;
}
