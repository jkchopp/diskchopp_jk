import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { lookupCep } from "@/server/cep/lookup";

describe("consulta de CEP", () => {
  it("preenche rua, bairro, cidade, UF e coordenadas (BrasilAPI)", async () => {
    const fetchJson = vi.fn(async () => ({
      status: 200,
      body: { cep: "16200020", state: "SP", city: "Birigüi", neighborhood: "Centro", street: "Rua Tupi", location: { coordinates: { latitude: "-21.28861", longitude: "-50.34" } } },
    }));
    expect(await lookupCep("16200-020", fetchJson)).toEqual({ zip: "16200-020", street: "Rua Tupi", district: "Centro", city: "Birigui", state: "SP", lat: -21.28861, lng: -50.34 });
  });
  it("usa o ViaCEP quando a BrasilAPI falha", async () => {
    const fetchJson = vi.fn(async (url: string) => {
      if (url.includes("brasilapi")) throw new Error("timeout");
      return { status: 200, body: { cep: "16071-205", logradouro: "Rua Canjiro Takebe", bairro: "Palmeiras", localidade: "Araçatuba", uf: "SP" } };
    });
    expect(await lookupCep("16071205", fetchJson)).toMatchObject({ street: "Rua Canjiro Takebe", city: "Araçatuba", lat: null });
  });
  it("CEP inexistente devolve null; CEP incompleto é erro", async () => {
    const fetchJson = vi.fn(async (url: string) => (url.includes("brasilapi") ? { status: 404, body: {} } : { status: 200, body: { erro: true } }));
    expect(await lookupCep("99999999", fetchJson)).toBeNull();
    await expect(lookupCep("1620", fetchJson)).rejects.toThrow("8 números");
  });
});
