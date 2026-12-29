import { describe, expect, it } from "vitest";
import {
  buildCustomerIndex,
  codeNumber,
  matchCustomer,
  matchProduct,
  parseBase44Workbook,
  parseDateTime,
  parseMethod,
  parseMoneyCents,
  parseStatus,
} from "@/domain/order-import";
import { readXlsxSheets } from "@/domain/xlsx";
import { storedZip } from "./zip-helper";

describe("importação de pedidos: conversões", () => {
  it("valores, datas, status, formas de pagamento e número do código", () => {
    expect(parseMoneyCents("279.9999999999999")).toBe(28000);
    expect(parseMoneyCents("R$ 1.234,56")).toBe(123456);
    expect(parseMoneyCents("")).toBeNull();
    expect(parseDateTime("2026-12-01 10:00")).toEqual({ date: "2026-12-01", time: "10:00" });
    expect(parseDateTime("05/12/2026")).toEqual({ date: "2026-12-05", time: null });
    expect(parseDateTime("46357.5")).toEqual({ date: "2026-12-01", time: "12:00" });
    expect(["Confirmado", "Entregue", "Recolhido", "Cancelado", "???"].map(parseStatus)).toEqual(["confirmed", "delivered", "picked_up", "cancelled", null]);
    expect(["PIX", "Boleto", "Dinheiro", "Cartão de Crédito", "Não informado"].map(parseMethod)).toEqual(["pix", "boleto", "cash", "credit", null]);
    expect(codeNumber("PED-202612-00525")).toBe(525);
    expect(codeNumber("PED-996567")).toBeNull();
    expect(codeNumber("PED-016327")).toBeNull();
  });
});

describe("importação de pedidos: nomes", () => {
  const customers = [
    { id: "a", name: "Bruno Teixeira", legalName: "" },
    { id: "b", name: "Célia Moura Fictícia Prado", legalName: "" },
    { id: "c", name: "AUTOPECAS EXEMPLO", legalName: "AUTOPECAS EXEMPLO LTDA" },
    { id: "d", name: "Rita Lopes", legalName: "" },
    { id: "e", name: "Rita Lopes", legalName: "" },
    { id: "f", name: "PAULO TESTE DOS SANTOS (SETS)", legalName: "" },
  ];
  const index = buildCustomerIndex(customers);
  it("liga por nome sem acento/maiúsculas, sem “(SETS)” e por nome parcial", () => {
    expect(matchCustomer("bruno teixeira ", index)).toMatchObject({ id: "a", how: "exact" });
    expect(matchCustomer("Celia Moura Ficticia Prado (SETS)", index)).toMatchObject({ id: "b", how: "partial" });
    expect(matchCustomer("AUTOPECAS", index)).toMatchObject({ id: "c", how: "partial" });
    expect(matchCustomer("Rita Lopes", index)).toMatchObject({ id: null, how: "ambiguous", candidates: ["d", "e"] });
    expect(matchCustomer("Gil Amaral dos Santos (SETS)", index)).toMatchObject({ id: null, how: "none" });
  });
  it("liga produtos por nome, ignorando JK/VINHO e acentos", () => {
    const products = [
      { name: "JK GOLD", brand: "NEW GOLD" },
      { name: "JK VINHO ROSÊ", brand: "BRASSER" },
      { name: "JK PILSEN", brand: "BRASSER" },
    ];
    expect(matchProduct({ product: "GOLD", brand: "GOLD" }, products)?.name).toBe("JK GOLD");
    expect(matchProduct({ product: "JK ROSÉ", brand: "VINHO ROSÉ" }, products)?.name).toBe("JK VINHO ROSÊ");
    expect(matchProduct({ product: "jk pilsen", brand: "" }, products)?.name).toBe("JK PILSEN");
    expect(matchProduct({ product: "JK ULTRA", brand: "ULTRA" }, products)).toBeNull();
  });
});

describe("importação de pedidos: planilha", () => {
  it("lê várias abas do .xlsx e monta pedidos, itens, serviços e pagamentos", async () => {
    const cell = (ref: string, v: string) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
    const row = (n: number, vals: string[]) => `<row r="${n}">${vals.map((v, i) => cell(String.fromCharCode(65 + i) + n, v)).join("")}</row>`;
    const sheet = (rows: string[][]) => `<worksheet><sheetData>${rows.map((r, i) => row(i + 1, r)).join("")}</sheetData></worksheet>`;
    const zip = storedZip({
      "xl/workbook.xml":
        '<workbook><sheets><sheet name="Resumo" sheetId="1" r:id="rId1"/><sheet name="Itens" sheetId="2" r:id="rId2"/><sheet name="Pedidos" sheetId="3" r:id="rId3"/><sheet name="Pagamentos" sheetId="4" r:id="rId4"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels":
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Target="worksheets/sheet4.xml"/></Relationships>',
      "xl/worksheets/sheet1.xml": sheet([["Resumo"]]),
      "xl/worksheets/sheet2.xml": sheet([
        ["Nº do pedido", "Produto", "Tamanho (L)", "Unidade", "Quantidade", "Preço unitário", "Acréscimo", "Valor do item", "Tipo do item", "Avulso", "Consignação: status"],
        ["PED-1", "JK GOLD", "30", "barril", "2", "280", "0", "560", "venda", "Não", "pendente"],
        ["PED-1", "Coca 2L", "0", "Unidade", "1", "12", "0", "12", "venda", "Sim", "pendente"],
        ["PED-1", "JK PILSEN", "30", "barril", "1", "345", "0", "345", "consignado", "Não", "consumido"],
        ["PED-1", "JK PILSEN", "30", "barril", "1.5", "345", "0", "345", "brinde?", "Não", ""],
      ]),
      "xl/worksheets/sheet3.xml": sheet([
        ["Nº do pedido", "Data do pedido", "Data de entrega", "Cliente", "Status do pedido", "Forma de pagamento", "Valor total", "Valor líquido a pagar", "Já pago"],
        ["PED-1", "2026-12-01", "2026-12-02 10:00", "Bar & Cia", "Entregue", "PIX", "917", "917", "100"],
        ["PED-1", "2026-12-01", "", "Repetido", "Entregue", "PIX", "1", "1", "0"],
        ["PED-2", "2026-12-01", "", "Outro", "Rascunho", "PIX", "1", "1", "0"],
      ]),
      "xl/worksheets/sheet4.xml": sheet([
        ["Nº do pedido", "Data do pagamento", "Tipo", "Valor", "Forma"],
        ["PED-1", "2026-12-02 11:00", "Pagamento", "100", "PIX"],
        ["PED-1", "2026-12-02 11:05", "Estorno", "50", "PIX"],
      ]),
    });
    const sheets = await readXlsxSheets(zip);
    expect(sheets.map((s) => s.name)).toEqual(["Resumo", "Itens", "Pedidos", "Pagamentos"]);
    const wb = parseBase44Workbook(sheets);
    expect(wb.orders).toHaveLength(1);
    expect(wb.orders[0]).toMatchObject({ code: "PED-1", number: 1, client: "Bar & Cia", status: "delivered", deliveryDate: "2026-12-02", deliveryTime: "10:00", dueCents: 91700, paidCents: 10000, method: "pix" });
    expect(wb.items.map((i) => [i.product, i.loose, i.consumed, i.quantity])).toEqual([
      ["JK GOLD", false, false, 2],
      ["Coca 2L", true, false, 1],
      ["JK PILSEN", false, true, 1],
    ]);
    expect(wb.payments.map((p) => [p.amountCents, p.reversal])).toEqual([
      [10000, false],
      [5000, true],
    ]);
    expect(wb.errors.map((e) => [e.sheet, e.line])).toEqual([
      ["Pedidos", 3],
      ["Pedidos", 4],
      ["Itens", 5],
    ]);
  });

  it("avisa quando falta a aba de pedidos ou de itens", () => {
    expect(parseBase44Workbook([{ name: "Clientes", rows: [["Nome"]] }]).errors[0].message).toMatch(/Pedidos/);
    expect(parseBase44Workbook([{ name: "Pedidos", rows: [["Nº do pedido"]] }]).errors[0].message).toMatch(/Itens/);
  });
});

describe("CSV único de itens com dados do pedido", () => {
  const csv = [
    ["Pedido", "Status do pedido", "Cliente", "Tipo de cliente", "Data do pedido", "Entrega", "Recolha", "Produto", "Estilo", "Volume do barril (L)", "Quantidade", "Tipo do item", "Preço por litro (R$)", "Valor unitário (R$)", "Valor do item (R$)", "Status do pagamento", "Forma de pagamento"],
    ["PED-1", "Recolhido", "Cliente Teste A", "Evento", "2026-12-28", "27/12/2026 15:35", "28/12/2026 12:44", "CHOPP X", "Pilsen", "50", "1", "Venda", "14,00", "700,00", "700,00", "Aguardando pagamento", "PIX"],
    ["PED-2", "Confirmado", "Cliente Teste B", "Evento", "2026-12-28", "28/12/2026 16:10", "Não informada", "CHOPP Y", "Pilsen", "50", "3", "Venda", "20,00", "1.000,00", "3.000,00", "Aguardando pagamento", "PIX"],
    ["PED-2", "Confirmado", "Cliente Teste B", "Evento", "2026-12-28", "28/12/2026 16:10", "Não informada", "CHOPP Y", "Pilsen", "50", "1", "Consignado", "20,00", "1.000,00", "1.000,00", "Aguardando pagamento", "PIX"],
  ];
  it("vira pedidos e itens; total soma só as vendas", () => {
    const wb = parseBase44Workbook([{ name: "Itens", rows: csv }]);
    expect(wb.errors).toEqual([]);
    expect(wb.orders.map((o) => [o.code, o.status, o.dueCents, o.deliveryTime])).toEqual([
      ["PED-1", "picked_up", 70000, "15:35"],
      ["PED-2", "confirmed", 300000, "16:10"],
    ]);
    expect(wb.items.map((i) => [i.code, i.liters, i.quantity, i.unitCents, i.lineCents, i.modality])).toEqual([
      ["PED-1", 50, 1, 70000, 70000, "sale"],
      ["PED-2", 50, 3, 100000, 300000, "sale"],
      ["PED-2", 50, 1, 100000, 100000, "consignment"],
    ]);
  });
});

describe("endereço de entrega da planilha", () => {
  it("separa rua, número, bairro, cidade e UF", async () => {
    const { parseAddressText } = await import("@/domain/order-import");
    expect(parseAddressText("Rua Bandeirantes 711, Centro — Birigui/SP")).toMatchObject({ street: "Rua Bandeirantes", number: "711", district: "Centro", city: "Birigui", state: "SP" });
    expect(parseAddressText("NOVE DE JULHO 2510, NOVO JARDIM STABILE — BIRIGUI/SP")).toMatchObject({ street: "NOVE DE JULHO", number: "2510", district: "NOVO JARDIM STABILE", city: "BIRIGUI", state: "SP" });
    expect(parseAddressText("Rua Tibiriçá 752")).toMatchObject({ street: "Rua Tibiriçá", number: "752", city: "" });
    expect(parseAddressText("Rua X, 10 - Centro - Araçatuba/SP CEP 16010-000")).toMatchObject({ street: "Rua X", number: "10", district: "Centro", city: "Araçatuba", state: "SP", zip: "16010-000" });
    expect(parseAddressText("Não informada")).toBeNull();
    expect(parseAddressText("")).toBeNull();
  });
});
