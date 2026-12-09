import { describe, expect, it } from "vitest";
import { contentDisposition, customerDisplayName, orderCode, orderPdfFilename, sameAddress } from "@/domain/order-document";
import { boletoIdentification } from "@/domain/payments";

const base = { street: "Rua Irmaos Chrisostomo de Oliveira", number: "624", complement: "", district: "Centro", city: "Penápolis", state: "SP", zip: "16300057" };

describe("sameAddress", () => {
  it("ignora pontuação, espaços, máscara de CEP e abreviações", () => {
    expect(sameAddress(base, { ...base, street: "R. Irmãos  Chrisostomo de Oliveira,", zip: "16300-057", city: "PENAPOLIS" })).toBe(true);
  });
  it("número ou complemento diferentes são endereços distintos", () => {
    expect(sameAddress(base, { ...base, number: "625" })).toBe(false);
    expect(sameAddress(base, { ...base, complement: "Fundos" })).toBe(false);
  });
  it("sem endereço não é igual", () => {
    expect(sameAddress(base, null)).toBe(false);
  });
});

describe("nome do arquivo do PDF", () => {
  const code = orderCode(1, "2026-12-09", false);
  it("código PED-AAAAMM-NNNNN", () => expect(code).toBe("PED-202612-00001"));
  it("duas vias e via única", () => {
    expect(orderPdfFilename({ code, draft: false, customerName: "BISTRÔ", via: null })).toBe("Pedido PED-202612-00001 - BISTRÔ.pdf");
    expect(orderPdfFilename({ code, draft: false, customerName: "BISTRÔ", via: "cliente" })).toBe("Pedido PED-202612-00001 - BISTRÔ - Via Cliente.pdf");
    expect(orderPdfFilename({ code, draft: false, customerName: "BISTRÔ", via: "jk" })).toBe("Pedido PED-202612-00001 - BISTRÔ - Via JK CHOPP.pdf");
  });
  it("remove caracteres inválidos e limita o tamanho sem cortar código nem extensão", () => {
    const n = orderPdfFilename({ code, draft: false, customerName: `Bar/Do "Zé": ${"x".repeat(300)}`, via: "cliente" });
    expect(n).not.toMatch(/[\\/:*?"<>|]/);
    expect(n.startsWith("Pedido PED-202612-00001 - Bar Do Zé")).toBe(true);
    expect(n.endsWith(" - Via Cliente.pdf")).toBe(true);
    expect(n.length).toBeLessThanOrEqual(120);
  });
  it("nome fantasia antes da razão social", () => {
    expect(customerDisplayName({ name: "BISTRÔ", legalName: "RAPHAEL FAVARO MELLES" })).toBe("BISTRÔ");
    expect(customerDisplayName({ name: "", legalName: "RAPHAEL FAVARO MELLES" })).toBe("RAPHAEL FAVARO MELLES");
  });
  it("Content-Disposition com UTF-8 e fallback ASCII", () => {
    const h = contentDisposition("Pedido PED-202612-00001 - BISTRÔ.pdf", true);
    expect(h).toMatch(/^attachment; filename="Pedido PED-202612-00001 - BISTRO\.pdf"; filename\*=UTF-8''/);
    expect(h).toContain("BISTR%C3%94");
    expect(contentDisposition("a.pdf", false)).toMatch(/^inline;/);
  });
});

describe("código do boleto", () => {
  it("preserva zeros à esquerda e separa da linha digitável", () => {
    expect(boletoIdentification({ idCode: "000123", code: "" })).toEqual({ idCode: "000123", typeableLine: null });
    const line = "23793.38128 60000.000003 00000.000400 1 84340000010000";
    expect(boletoIdentification({ code: line })).toEqual({ idCode: null, typeableLine: line });
    expect(boletoIdentification({ code: "86" })).toEqual({ idCode: "86", typeableLine: null });
    expect(boletoIdentification(undefined)).toEqual({ idCode: null, typeableLine: null });
  });
});
