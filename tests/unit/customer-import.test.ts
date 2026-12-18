import { describe, expect, it } from "vitest";
import { decodeCsv, fixDocument, importTemplateCsv, parseCsv, parseKind, readImport } from "@/domain/customer-import";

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
