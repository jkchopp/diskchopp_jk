/**
 * CNPJ numérico e alfanumérico, máscaras, mapeamento da CNPJá e provedor
 * (todas as respostas são simuladas: nenhuma chamada de rede real).
 */
import { describe, expect, it, vi } from "vitest";
import { checkTaxId, cleanTaxId, formatTaxId, isValidCnpj, isValidCpf, maskTaxIdInput, normalizeTaxId, taxIdKind, withCnpjCheckDigits } from "@/domain/tax-id";
import { applyRegistryFields, fillEmptyFields, isActiveStatus, registryDiff, registrySuggestions, type RegistryData } from "@/domain/registry";
import { buildCommercialUrl, lookupOffice, mapOffice, MOCK_CNPJ, providerConfig, ProviderError, type ProviderConfig } from "@/server/cnpj/provider";

describe("CNPJ/CPF: validação e normalização", () => {
  it("valida o exemplo oficial de CNPJ alfanumérico da Receita", () => {
    expect(isValidCnpj("12.ABC.345/01DE-35")).toBe(true);
    expect(isValidCnpj("12ABC34501DE35")).toBe(true);
    expect(isValidCnpj("12ABC34501DE36")).toBe(false);
  });
  it("aceita colagem em minúsculas e com espaços/pontuação", () => {
    expect(isValidCnpj(" 12.abc.345/01de-35 ")).toBe(true);
    expect(cleanTaxId("12.abc.345/01de-35")).toBe("12ABC34501DE35");
  });
  it("valida CNPJ numérico com e sem máscara", () => {
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("11222333000181")).toBe(true);
    expect(isValidCnpj("11222333000182")).toBe(false);
    expect(isValidCnpj("11111111111111")).toBe(false);
  });
  it("preserva zeros à esquerda (documento é texto)", () => {
    const cnpj = withCnpjCheckDigits("001234560001");
    expect(cnpj.startsWith("00")).toBe(true);
    expect(isValidCnpj(cnpj)).toBe(true);
    expect(cleanTaxId(formatTaxId(cnpj))).toBe(cnpj);
    expect(isValidCpf("012.345.678-90")).toBe(true);
    expect(cleanTaxId("012.345.678-90")).toBe("01234567890");
  });
  it("rejeita caracteres inválidos e letras nos dígitos verificadores", () => {
    expect(normalizeTaxId("12ABC345*1DE35").invalidChars).toBe(true);
    expect(checkTaxId("12ABC345*1DE35").ok).toBe(false);
    const r = checkTaxId("12ABC34501DE3X", "cnpj");
    expect(r.ok).toBe(false);
    expect(checkTaxId("1234", "cnpj")).toMatchObject({ ok: false, reason: "length" });
  });
  it("valida CPF", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("529.982.247-26")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false);
    expect(checkTaxId("52998224725")).toMatchObject({ ok: true, kind: "cpf" });
  });
  it("máscara progressiva aceita letras só na base do CNPJ", () => {
    expect(maskTaxIdInput("12abc34501de35")).toBe("12.ABC.345/01DE-35");
    expect(maskTaxIdInput("12ABC34501DEXY", "cnpj")).toBe("12.ABC.345/01DE");
    expect(maskTaxIdInput("52998224725", "cpf")).toBe("529.982.247-25");
    expect(maskTaxIdInput("11222333000181")).toBe("11.222.333/0001-81");
  });
  it("formata para exibição e identifica o tipo", () => {
    expect(formatTaxId("11222333000181")).toBe("11.222.333/0001-81");
    expect(formatTaxId("12ABC34501DE35")).toBe("12.ABC.345/01DE-35");
    expect(formatTaxId("52998224725")).toBe("529.982.247-25");
    expect(formatTaxId("abc")).toBe("abc");
    expect(taxIdKind("52998224725")).toBe("cpf");
    expect(taxIdKind("12ABC34501DE35")).toBe("cnpj");
  });
});

const office = (over: Record<string, unknown> = {}) => ({
  taxId: MOCK_CNPJ.head,
  updated: "2026-11-01T00:00:00.000Z",
  alias: "Fantasia",
  head: true,
  status: { id: 2, text: "Ativa" },
  statusDate: "2015-01-01",
  address: { municipality: 3550308, street: "Rua A", number: "1", details: null, district: "Centro", city: "São Paulo", state: "sp", zip: "01001-000" },
  mainActivity: { id: 5611204, text: "Bares" },
  phones: [{ area: "11", number: "30000000" }],
  emails: [{ address: "a@exemplo.test" }],
  company: { name: "EMPRESA LTDA", simples: { optant: true, since: "2016-01-01" }, simei: { optant: false, since: null } },
  registrations: [{ number: "1", state: "SP", enabled: true, status: { id: 1, text: "Sem restrição" }, type: { id: 1, text: "IE Normal" } }],
  ...over,
});

describe("Mapeamento da resposta", () => {
  it("mapeia campos e não infere regime tributário sem consulta fiscal", () => {
    const d = mapOffice(office() as never, { fiscal: false, maxAgeDays: 30, now: new Date("2026-11-10") });
    expect(d).toMatchObject({ name: "EMPRESA LTDA", alias: "Fantasia", head: true, statusDate: "2015-01-01", stale: false });
    expect(d.address).toMatchObject({ state: "SP", zip: "01001000", municipality: "3550308", complement: null });
    expect(d.mainActivity).toEqual({ id: "5611204", text: "Bares" });
    expect(d.phones).toEqual(["1130000000"]);
    expect(d.fiscal).toBeUndefined();
  });
  it("matriz x filial e dados antigos (stale)", () => {
    const d = mapOffice(office({ head: false, updated: "2025-01-01" }) as never, { fiscal: false, maxAgeDays: 30, now: new Date("2026-11-10") });
    expect(d.head).toBe(false);
    expect(d.stale).toBe(true);
  });
  it("consulta fiscal traz Simples/MEI e inscrições", () => {
    const d = mapOffice(office() as never, { fiscal: true, maxAgeDays: 30 });
    expect(d.fiscal?.simples).toEqual({ optant: true, since: "2016-01-01" });
    expect(d.fiscal?.registrations[0]).toMatchObject({ number: "1", state: "SP", enabled: true });
  });
  it("resposta parcial vira 'Não informado' (null), sem quebrar", () => {
    const d = mapOffice({ taxId: MOCK_CNPJ.head } as never, { fiscal: false, maxAgeDays: 30 });
    expect(d.name).toBeNull();
    expect(d.head).toBeNull();
    expect(d.address.street).toBeNull();
    expect(isActiveStatus(d.status)).toBeNull();
  });
});

describe("Comparativo e aplicação de campos", () => {
  const data = mapOffice(office({ address: { street: "Rua Nova", number: null, city: "São Paulo", state: "SP" }, alias: null }) as never, { fiscal: false, maxAgeDays: 30 }) as RegistryData;
  it("nunca sugere vazio/nulo e preenche só campos vazios em cadastro novo", () => {
    const sug = registrySuggestions(data);
    expect(sug.number).toBeUndefined();
    expect(sug.name).toBeUndefined();
    const filled = fillEmptyFields({ legalName: "", name: "Bar do Zé", phone: "" }, data);
    expect(filled).toMatchObject({ legalName: "EMPRESA LTDA", name: "Bar do Zé", phone: "1130000000" });
  });
  it("diff ignora campos iguais (normalizados) e aplica só os escolhidos", () => {
    const diffs = registryDiff({ legalName: "empresa  ltda", street: "Rua Velha", number: "99", phone: "(11) 3000-0000" }, data);
    expect(diffs.map((d) => d.field)).toEqual(["street", "city", "state", "email"]);
    const out = applyRegistryFields({ street: "Rua Velha", number: "99" }, data, ["street", "number"]);
    expect(out).toEqual({ street: "Rua Nova", number: "99" });
  });
});

function cfg(over: Partial<ProviderConfig> = {}): ProviderConfig {
  return { mode: "commercial", apiKey: "test-key-not-real", maxAgeDays: 30, maxStaleDays: 365, timeoutMs: 1000, fallbackPublic: false, ...over };
}
const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", ...(init.headers ?? {}) }, ...init });

describe("Provedor CNPJá (respostas simuladas)", () => {
  it("modo comercial: host fixo, cabeçalho de autorização, estratégia de cache e custo", async () => {
    const f = vi.fn<(u: string, i: RequestInit) => Promise<Response>>(async () => json(office(), { headers: { "cnpja-request-cost": "1" } }));
    const r = await lookupOffice(MOCK_CNPJ.head, "basic", cfg(), f);
    const [url, init] = f.mock.calls[0];
    expect(url.startsWith("https://api.cnpja.com/office/" + MOCK_CNPJ.head + "?")).toBe(true);
    expect(url).toContain("strategy=CACHE_IF_ERROR");
    expect(url).toContain("maxAge=30");
    expect(url).toContain("maxStale=365");
    expect(url).toContain("sync=true");
    expect(url).not.toContain("simples");
    expect((init.headers as Record<string, string>).Authorization).toBe("test-key-not-real");
    expect(init.redirect).toBe("error");
    expect(r).toMatchObject({ cost: 1, mode: "commercial" });
  });
  it("consulta fiscal e atualização online usam parâmetros próprios", () => {
    expect(buildCommercialUrl(MOCK_CNPJ.head, "fiscal", cfg())).toContain("simples=true&registrations=ORIGIN");
    expect(buildCommercialUrl(MOCK_CNPJ.head, "online", cfg())).toContain("strategy=ONLINE");
    expect(buildCommercialUrl(MOCK_CNPJ.head, "online", cfg())).not.toContain("maxAge");
  });
  it("aceita CNPJ alfanumérico no caminho (sem letras removidas)", async () => {
    const f = vi.fn(async () => json(office({ taxId: MOCK_CNPJ.alnum })));
    const r = await lookupOffice(MOCK_CNPJ.alnum, "basic", cfg(), f);
    expect((f.mock.calls[0] as unknown as [string])[0]).toContain(`/office/${MOCK_CNPJ.alnum}?`);
    expect(r.data.taxId).toBe(MOCK_CNPJ.alnum);
  });
  it("modo público: open.cnpja.com sem chave; recusa consultas com custo", async () => {
    const f = vi.fn<(u: string, i: RequestInit) => Promise<Response>>(async () => json(office()));
    await lookupOffice(MOCK_CNPJ.head, "basic", cfg({ mode: "public", apiKey: null }), f);
    expect(f.mock.calls[0][0]).toBe(`https://open.cnpja.com/office/${MOCK_CNPJ.head}`);
    expect((f.mock.calls[0][1].headers as Record<string, string>).Authorization).toBeUndefined();
    await expect(lookupOffice(MOCK_CNPJ.head, "fiscal", cfg({ mode: "public" }), f)).rejects.toMatchObject({ code: "not_configured" });
  });
  it("modos mock e disabled não fazem rede", async () => {
    const f = vi.fn();
    const r = await lookupOffice(MOCK_CNPJ.branch, "basic", cfg({ mode: "mock" }), f as never);
    expect(r.data.head).toBe(false);
    await expect(lookupOffice(MOCK_CNPJ.head, "basic", cfg({ mode: "disabled" }), f as never)).rejects.toMatchObject({ code: "disabled" });
    expect(f).not.toHaveBeenCalled();
  });
  it("classifica erros: 401, 404, 429 crédito, 429 limite (Retry-After), 503 e timeout", async () => {
    const run = (res: Response) => lookupOffice(MOCK_CNPJ.head, "basic", cfg(), async () => res).catch((e: ProviderError) => e);
    expect(await run(new Response("", { status: 401 }))).toMatchObject({ code: "not_configured" });
    expect(await run(new Response("", { status: 404 }))).toMatchObject({ code: "not_found" });
    expect(await run(new Response('{"message":"Insufficient credits"}', { status: 429 }))).toMatchObject({ code: "credits" });
    expect(await run(new Response('{"message":"Too many requests"}', { status: 429, headers: { "retry-after": "17" } }))).toMatchObject({ code: "rate_limit", retryAfterSec: 17 });
    expect(await run(new Response("", { status: 503 }))).toMatchObject({ code: "unavailable" });
    const slow = (_u: string, i: RequestInit) => new Promise<Response>((_, rej) => i.signal?.addEventListener("abort", () => rej(new Error("aborted"))));
    await expect(lookupOffice(MOCK_CNPJ.head, "basic", cfg({ timeoutMs: 1000 }), slow)).rejects.toMatchObject({ code: "unavailable" });
  });
  it("sem chave no modo comercial: precisa de configuração (sem chamada)", async () => {
    const f = vi.fn();
    await expect(lookupOffice(MOCK_CNPJ.head, "basic", cfg({ apiKey: null }), f as never)).rejects.toMatchObject({ code: "not_configured" });
    expect(f).not.toHaveBeenCalled();
  });
  it("rejeita resposta de outro CNPJ ou fora do formato", async () => {
    await expect(lookupOffice(MOCK_CNPJ.head, "basic", cfg(), async () => json(office({ taxId: MOCK_CNPJ.branch })))).rejects.toMatchObject({ code: "invalid_response" });
    await expect(lookupOffice(MOCK_CNPJ.head, "basic", cfg(), async () => json({ foo: 1 }))).rejects.toMatchObject({ code: "invalid_response" });
    await expect(lookupOffice(MOCK_CNPJ.head, "basic", cfg(), async () => new Response("<html>", { status: 200 }))).rejects.toMatchObject({ code: "invalid_response" });
  });
  it("não chama a fonte com documento inválido", async () => {
    const f = vi.fn();
    await expect(lookupOffice("11222333000182", "basic", cfg(), f as never)).rejects.toMatchObject({ code: "bad_request" });
    expect(f).not.toHaveBeenCalled();
  });
  it("erros não carregam a chave nem o corpo da resposta", async () => {
    const e = await lookupOffice(MOCK_CNPJ.head, "basic", cfg(), async () => new Response('{"secret":"raw"}', { status: 500 })).catch((x) => x);
    expect(JSON.stringify(e)).not.toContain("test-key-not-real");
    expect(String(e.message)).not.toContain("raw");
  });
  it("fallback para a API pública só quando configurado", async () => {
    const f = vi.fn(async (u: string) => (u.startsWith("https://api.") ? new Response("", { status: 503 }) : json(office())));
    await expect(lookupOffice(MOCK_CNPJ.head, "basic", cfg(), f)).rejects.toMatchObject({ code: "unavailable" });
    const r = await lookupOffice(MOCK_CNPJ.head, "basic", cfg({ fallbackPublic: true }), f);
    expect(r.mode).toBe("public");
  });
  it("configuração: Preview simulado por padrão, produção desativada por padrão", () => {
    expect(providerConfig({ VERCEL_ENV: "preview" } as never).mode).toBe("mock");
    expect(providerConfig({ VERCEL_ENV: "production" } as never).mode).toBe("disabled");
    expect(providerConfig({ CNPJA_MODE: "COMMERCIAL", CNPJA_API_KEY: " k " } as never)).toMatchObject({ mode: "commercial", apiKey: "k" });
  });
});
