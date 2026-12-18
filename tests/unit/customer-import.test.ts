import { describe, expect, it } from "vitest";
import { decodeCsv, fixDocument, importTemplateCsv, parseCsv, parseKind, readImport, readImportTable } from "@/domain/customer-import";
import { readXlsx } from "@/domain/xlsx";

describe("importação de clientes: CSV", () => {
  it("lê ';' com aspas, aspas duplicadas e quebra de linha dentro de aspas", () => {
    const t = 'Nome;Obs\r\n"Bar; Lanches";"Disse ""oi""\nnova linha"\r\nOutro;x';
    expect(parseCsv(t)).toEqual([
      ["Nome", "Obs"],
      ["Bar; Lanches", 'Disse "oi"\nnova linha'],
      ["Outro", "x"],
    ]);
  });

  it("detecta vírgula e tabulação", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("decodifica UTF-8 com BOM e Windows-1252 (Excel)", () => {
    const utf8 = new TextEncoder().encode("\uFEFFRazão");
    expect(decodeCsv(utf8)).toBe("Razão");
    const latin = new Uint8Array([0x52, 0x61, 0x7a, 0xe3, 0x6f]); // "Razão" em Windows-1252
    expect(decodeCsv(latin)).toBe("Razão");
  });

  it("mapeia cabeçalhos com/sem acento e ignora colunas desconhecidas e linhas vazias", () => {
    const r = readImport("NOME FANTASIA;Razão Social;CNPJ;Celular;Município;uf;Tipo;Cor favorita\nBar A;Bar A Ltda;1222333000181;11 99999-0000;Santos;sp;Evento;azul\n;;;;;;;\nBar B;;;;;;Ponto fixo;");
    expect(r.error).toBeUndefined();
    expect(r.ignoredColumns).toEqual(["Cor favorita"]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ line: 2, name: "Bar A", legalName: "Bar A Ltda", document: "01222333000181", phone: "11 99999-0000", city: "Santos", state: "SP", kind: "event" });
    expect(r.rows[1]).toMatchObject({ line: 4, name: "Bar B", kind: "fixed" });
  });

  it("exige coluna Nome e avisa tipo inválido", () => {
    expect(readImport("Telefone\n123").error).toMatch(/Nome/);
    expect(readImport("").error).toMatch(/vazio/);
    expect(readImport("Nome;Tipo\nX;Atacado").badKinds).toEqual([{ line: 2, value: "Atacado" }]);
  });

  it("tipo, zeros à esquerda e modelo", () => {
    expect(parseKind("Ponto Fixo")).toBe("fixed");
    expect(parseKind("eventual")).toBe("event");
    expect(parseKind("")).toBeUndefined();
    expect(fixDocument("52998224725")).toBe("52998224725");
    expect(fixDocument("1222333000181")).toBe("01222333000181");
    const tpl = importTemplateCsv();
    expect(tpl.startsWith("\uFEFFTipo;Nome;")).toBe(true);
    const back = readImport(decodeCsv(new TextEncoder().encode(tpl)));
    expect(back.rows.map((r) => r.kind)).toEqual(["fixed", "event"]);
  });
});

describe("importação de clientes: planilha exportada de outro sistema", () => {
  const head = "Categoria;Tipo;Nome / Razão social;Nome fantasia;CPF;CNPJ;Inscrição estadual;Telefone;WhatsApp;E-mail;CEP;Endereço;Número;Complemento;Bairro;Cidade;UF;Referência;Responsável;Telefone do responsável;Status;Equipamentos fixos (qtd);Preços personalizados (qtd);Observações;Criado em;ID";
  it("usa Nome / Razão social quando não há nome fantasia; Tipo PF/PJ não é erro; Categoria define o tipo", () => {
    const r = readImport(
      `${head}\nEvento;PF;JOSÉ DA SILVA;;529.982.247-25;;;;+55 18 99999-0000;;16012-300;Rua A;10;;Centro;Araçatuba;SP;Perto da praça;;;Ativo;0;0;"Festa\nsábado";2026-11-18;abc\n` +
        `Ponto fixo;PJ;EMPRESA LTDA;BAR DA EMPRESA;;11.222.333/0001-81;123456;1836599900;;;;;;;;;;;Carlos;18 98888-0000;Inativo;2;1;;2026-11-13;def\n` +
        `Inadimplente;PJ;OUTRA LTDA;;;;;;;;;;;;;;;;;;Ativo;0;0;;;`,
    );
    expect(r.error).toBeUndefined();
    expect(r.ignoredColumns).toEqual([]);
    expect(r.badKinds).toEqual([{ line: 4, value: "Inadimplente" }]);
    expect(r.rows[0]).toMatchObject({ kind: "event", name: "JOSÉ DA SILVA", document: "529.982.247-25", phone: "+55 18 99999-0000", status: "active", notes: "Festa\nsábado\nReferência: Perto da praça" });
    expect(r.rows[0].legalName).toBeUndefined();
    expect(r.rows[1]).toMatchObject({ kind: "fixed", name: "BAR DA EMPRESA", legalName: "EMPRESA LTDA", document: "11.222.333/0001-81", phone: "1836599900", contactName: "Carlos", contactPhone: "18 98888-0000", status: "inactive", notes: "Inscrição estadual: 123456" });
    expect(r.rows[2]).toMatchObject({ name: "OUTRA LTDA", notes: "Categoria na planilha: Inadimplente" });
    expect(r.rows[2].kind).toBeUndefined();
  });
});

/** ZIP sem compressão (suficiente para testar a leitura do .xlsx). */
function storedZip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const n = enc.encode(name);
    const d = enc.encode(content);
    const local = new Uint8Array(30 + n.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint32(18, d.length, true);
    lv.setUint32(22, d.length, true);
    lv.setUint16(26, n.length, true);
    local.set(n, 30);
    const c = new Uint8Array(46 + n.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint32(20, d.length, true);
    cv.setUint32(24, d.length, true);
    cv.setUint16(28, n.length, true);
    cv.setUint32(42, offset, true);
    c.set(n, 46);
    parts.push(local, d);
    central.push(c);
    offset += local.length + d.length;
  }
  const cdSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((a, c) => a + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

describe("importação de clientes: .xlsx", () => {
  it("lê textos compartilhados, texto embutido, números e células vazias", async () => {
    const zip = storedZip({
      "xl/workbook.xml": '<workbook><sheets><sheet name="Clientes" sheetId="1" r:id="rId1"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
      "xl/sharedStrings.xml": "<sst><si><t>Nome</t></si><si><r><t>Bar </t></r><r><t>&amp; Cia</t></r></si></sst>",
      "xl/worksheets/sheet1.xml":
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Telefone</t></is></c></row>' +
        '<row r="3"><c r="A3" t="s"><v>1</v></c><c r="C3"><v>1.8991999947E10</v></c></row></sheetData></worksheet>',
    });
    const table = await readXlsx(zip);
    expect(table).toEqual([["Nome", "", "Telefone"], [], ["Bar & Cia", "", "18991999947"]]);
    const r = readImportTable(table);
    expect(r.rows).toEqual([{ line: 3, name: "Bar & Cia", phone: "18991999947" }]);
  });

  it("recusa arquivo que não é zip", async () => {
    await expect(readXlsx(new TextEncoder().encode("Nome;Telefone"))).rejects.toThrow();
  });
});
