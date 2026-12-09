import "server-only";
import { z } from "zod";
import type { RegistryData } from "@/domain/registry";
import { isValidCnpj, withCnpjCheckDigits } from "@/domain/tax-id";

/**
 * Provedor de consulta de CNPJ (CNPJá). Só o servidor chama a fonte externa.
 * A chave, os cabeçalhos e a resposta bruta nunca saem deste módulo: não vão
 * para logs, telemetria, banco, PDFs nem mensagens de erro.
 */

export type CnpjaMode = "commercial" | "public" | "mock" | "disabled";
export type LookupPurpose = "basic" | "fiscal" | "online";

export interface ProviderConfig {
  mode: CnpjaMode;
  apiKey: string | null;
  maxAgeDays: number;
  maxStaleDays: number;
  timeoutMs: number;
  /** Fallback explícito para a API pública quando a comercial falhar (padrão: desligado). */
  fallbackPublic: boolean;
}

const COMMERCIAL_HOST = "https://api.cnpja.com";
const PUBLIC_HOST = "https://open.cnpja.com";

function intEnv(v: string | undefined, def: number, min: number, max: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? Math.trunc(n) : def;
}

export function providerConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  const raw = (env.CNPJA_MODE ?? "").trim().toLowerCase();
  const isProd = env.VERCEL_ENV === "production" || (env.NODE_ENV === "production" && !env.VERCEL_ENV && !env.CI);
  const mode: CnpjaMode = raw === "commercial" || raw === "public" || raw === "mock" || raw === "disabled" ? raw : isProd ? "disabled" : "mock";
  return {
    mode,
    apiKey: env.CNPJA_API_KEY?.trim() || null,
    maxAgeDays: intEnv(env.CNPJA_MAX_AGE_DAYS, 30, 0, 3650),
    maxStaleDays: intEnv(env.CNPJA_MAX_STALE_DAYS, 365, 0, 3650),
    timeoutMs: intEnv(env.CNPJA_TIMEOUT_MS, 8000, 1000, 30000),
    fallbackPublic: env.CNPJA_FALLBACK_PUBLIC === "true",
  };
}

export type ProviderErrorCode = "disabled" | "not_configured" | "not_found" | "credits" | "rate_limit" | "unavailable" | "bad_request" | "invalid_response";

export class ProviderError extends Error {
  constructor(
    public readonly code: ProviderErrorCode,
    public readonly retryAfterSec: number | null = null,
  ) {
    super(code);
  }
}

export interface ProviderResult {
  data: RegistryData;
  cost: number | null;
  mode: CnpjaMode;
}

// ─────────── Validação da resposta (tolerante a campos ausentes) ───────────

const str = z.string().nullish();
const idText = z.object({ id: z.union([z.number(), z.string()]).nullish(), text: str }).nullish();
const optantSchema = z.object({ optant: z.boolean().nullish(), since: str }).nullish();

export const officeSchema = z.object({
  taxId: z.string(),
  updated: str,
  alias: str,
  head: z.boolean().nullish(),
  statusDate: str,
  status: idText,
  address: z
    .object({
      municipality: z.union([z.number(), z.string()]).nullish(),
      street: str,
      number: str,
      details: str,
      district: str,
      city: str,
      state: str,
      zip: str,
    })
    .nullish(),
  mainActivity: idText,
  phones: z.array(z.object({ area: str, number: str })).nullish(),
  emails: z.array(z.object({ address: str })).nullish(),
  company: z
    .object({
      name: str,
      simples: optantSchema,
      simei: optantSchema,
    })
    .nullish(),
  registrations: z
    .array(
      z.object({
        number: str,
        state: str,
        enabled: z.boolean().nullish(),
        status: idText,
        type: idText,
      }),
    )
    .nullish(),
});

type Office = z.infer<typeof officeSchema>;

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

export function mapOffice(o: Office, opts: { fiscal: boolean; maxAgeDays: number; now?: Date }): RegistryData {
  const a = o.address ?? {};
  const updated = clean(o.updated);
  const ageDays = updated ? ((opts.now ?? new Date()).getTime() - new Date(updated).getTime()) / 86_400_000 : null;
  const statusId = o.status?.id;
  const data: RegistryData = {
    taxId: o.taxId.toUpperCase(),
    name: clean(o.company?.name),
    alias: clean(o.alias),
    head: typeof o.head === "boolean" ? o.head : null,
    status: { id: statusId === null || statusId === undefined || statusId === "" ? null : Number(statusId), text: clean(o.status?.text) },
    statusDate: clean(o.statusDate),
    address: {
      street: clean(a.street),
      number: clean(a.number),
      complement: clean(a.details),
      district: clean(a.district),
      city: clean(a.city),
      state: clean(a.state)?.toUpperCase() ?? null,
      zip: clean(a.zip)?.replace(/\D/g, "") || null,
      municipality: a.municipality === null || a.municipality === undefined ? null : String(a.municipality),
    },
    mainActivity: o.mainActivity && o.mainActivity.id !== null && o.mainActivity.id !== undefined ? { id: String(o.mainActivity.id), text: clean(o.mainActivity.text) } : null,
    phones: (o.phones ?? []).map((p) => [p.area, p.number].filter(Boolean).join("")).filter((p) => p.length >= 8).slice(0, 5),
    emails: (o.emails ?? []).map((e) => clean(e.address)).filter((e): e is string => !!e).slice(0, 5),
    updated,
    stale: ageDays !== null && ageDays > opts.maxAgeDays,
  };
  if (opts.fiscal) {
    const opt = (s: { optant?: boolean | null; since?: string | null } | null | undefined) =>
      s && typeof s.optant === "boolean" ? { optant: s.optant, since: clean(s.since) } : null;
    data.fiscal = {
      simples: opt(o.company?.simples),
      simei: opt(o.company?.simei),
      registrations: (o.registrations ?? [])
        .filter((r) => clean(r.number))
        .map((r) => ({ number: clean(r.number)!, state: (clean(r.state) ?? "").toUpperCase(), enabled: r.enabled === true, status: clean(r.status?.text), type: clean(r.type?.text) })),
    };
  }
  return data;
}

// ─────────── Chamada HTTP ───────────

function parseRetryAfter(h: string | null): number | null {
  if (!h) return null;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.max(0, Math.ceil(n));
  const t = Date.parse(h);
  return Number.isFinite(t) ? Math.max(0, Math.ceil((t - Date.now()) / 1000)) : null;
}

async function classifyHttpError(res: Response): Promise<ProviderError> {
  if (res.status === 401 || res.status === 403) return new ProviderError("not_configured");
  if (res.status === 404) return new ProviderError("not_found");
  if (res.status === 400) return new ProviderError("bad_request");
  if (res.status === 429) {
    // Corpo lido só para classificar (crédito x limite); nunca é registrado.
    const body = (await res.text().catch(() => "")).slice(0, 2000).toLowerCase();
    if (/cr[eé]dit|credit|saldo|balance/.test(body)) return new ProviderError("credits");
    return new ProviderError("rate_limit", parseRetryAfter(res.headers.get("retry-after")));
  }
  return new ProviderError("unavailable");
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

async function httpGet(url: string, headers: Record<string, string>, timeoutMs: number, fetchImpl: FetchLike): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { method: "GET", headers: { Accept: "application/json", ...headers }, signal: ctrl.signal, redirect: "error", cache: "no-store" });
  } catch {
    throw new ProviderError("unavailable");
  } finally {
    clearTimeout(timer);
  }
}

export function buildCommercialUrl(taxId: string, purpose: LookupPurpose, cfg: Pick<ProviderConfig, "maxAgeDays" | "maxStaleDays">): string {
  const p = new URLSearchParams();
  if (purpose === "online") p.set("strategy", "ONLINE");
  else {
    p.set("strategy", "CACHE_IF_ERROR");
    p.set("maxAge", String(cfg.maxAgeDays));
    p.set("maxStale", String(cfg.maxStaleDays));
  }
  p.set("sync", "true");
  if (purpose === "fiscal") {
    p.set("simples", "true");
    p.set("registrations", "ORIGIN");
  }
  return `${COMMERCIAL_HOST}/office/${encodeURIComponent(taxId)}?${p.toString()}`;
}

async function parseOffice(res: Response, taxId: string, fiscal: boolean, cfg: ProviderConfig): Promise<RegistryData> {
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new ProviderError("invalid_response");
  }
  const parsed = officeSchema.safeParse(json);
  if (!parsed.success) throw new ProviderError("invalid_response");
  // A fonte deve devolver exatamente o CNPJ pedido.
  if (parsed.data.taxId.toUpperCase().replace(/[^0-9A-Z]/g, "") !== taxId) throw new ProviderError("invalid_response");
  return mapOffice(parsed.data, { fiscal, maxAgeDays: cfg.maxAgeDays });
}

async function commercial(taxId: string, purpose: LookupPurpose, cfg: ProviderConfig, fetchImpl: FetchLike): Promise<ProviderResult> {
  if (!cfg.apiKey) throw new ProviderError("not_configured");
  const res = await httpGet(buildCommercialUrl(taxId, purpose, cfg), { Authorization: cfg.apiKey }, cfg.timeoutMs, fetchImpl);
  if (!res.ok) throw await classifyHttpError(res);
  const costH = res.headers.get("cnpja-request-cost");
  const cost = costH !== null && Number.isFinite(Number(costH)) ? Number(costH) : null;
  return { data: await parseOffice(res, taxId, purpose === "fiscal", cfg), cost, mode: "commercial" };
}

async function publicApi(taxId: string, purpose: LookupPurpose, cfg: ProviderConfig, fetchImpl: FetchLike): Promise<ProviderResult> {
  // A API pública não aceita estratégia/fiscal: devolve só os dados básicos.
  const res = await httpGet(`${PUBLIC_HOST}/office/${encodeURIComponent(taxId)}`, {}, cfg.timeoutMs, fetchImpl);
  if (!res.ok) throw await classifyHttpError(res);
  const data = await parseOffice(res, taxId, false, cfg);
  return { data, cost: 0, mode: "public" };
}

export async function lookupOffice(taxId: string, purpose: LookupPurpose, cfg: ProviderConfig = providerConfig(), fetchImpl: FetchLike = fetch): Promise<ProviderResult> {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(taxId) || !isValidCnpj(taxId)) throw new ProviderError("bad_request");
  switch (cfg.mode) {
    case "disabled":
      throw new ProviderError("disabled");
    case "mock":
      return mockLookup(taxId, purpose, cfg);
    case "public":
      if (purpose !== "basic") throw new ProviderError("not_configured");
      return publicApi(taxId, purpose, cfg, fetchImpl);
    case "commercial":
      try {
        return await commercial(taxId, purpose, cfg, fetchImpl);
      } catch (e) {
        if (cfg.fallbackPublic && purpose === "basic" && e instanceof ProviderError && (e.code === "unavailable" || e.code === "credits")) {
          return publicApi(taxId, purpose, cfg, fetchImpl);
        }
        throw e;
      }
  }
}

export async function creditBalance(cfg: ProviderConfig = providerConfig(), fetchImpl: FetchLike = fetch): Promise<{ total: number | null; parts: Record<string, number> }> {
  if (cfg.mode === "mock") return { total: 1000, parts: { simulado: 1000 } };
  if (cfg.mode !== "commercial") throw new ProviderError(cfg.mode === "disabled" ? "disabled" : "not_configured");
  if (!cfg.apiKey) throw new ProviderError("not_configured");
  const res = await httpGet(`${COMMERCIAL_HOST}/credit`, { Authorization: cfg.apiKey }, cfg.timeoutMs, fetchImpl);
  if (!res.ok) throw await classifyHttpError(res);
  const json = (await res.json().catch(() => null)) as unknown;
  if (!json || typeof json !== "object") throw new ProviderError("invalid_response");
  const parts: Record<string, number> = {};
  for (const [k, v] of Object.entries(json as Record<string, unknown>)) if (typeof v === "number" && Number.isFinite(v)) parts[k] = v;
  const vals = Object.values(parts);
  return { total: vals.length ? vals.reduce((a, b) => a + b, 0) : null, parts };
}

// ─────────── Modo simulado (dados fictícios) ───────────

export const MOCK_CNPJ = {
  head: withCnpjCheckDigits("112223330001"),
  branch: withCnpjCheckDigits("112223330002"),
  alnum: withCnpjCheckDigits("12ABC34501DE"),
  notFound: withCnpjCheckDigits("999999990001"),
  credits: withCnpjCheckDigits("999999980001"),
  rateLimit: withCnpjCheckDigits("999999970001"),
  unavailable: withCnpjCheckDigits("999999960001"),
  stale: withCnpjCheckDigits("999999950001"),
  inactive: withCnpjCheckDigits("999999940001"),
  partial: withCnpjCheckDigits("999999930001"),
  timeout: withCnpjCheckDigits("999999920001"),
} as const;

function mockOffice(taxId: string, over: Partial<Office> = {}): Office {
  const base = taxId.slice(0, 8);
  return {
    taxId,
    updated: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    alias: `CHOPERIA FICTÍCIA ${base}`,
    head: taxId.slice(8, 12) === "0001",
    statusDate: "2015-03-10",
    status: { id: 2, text: "Ativa" },
    address: { municipality: 3550308, street: "Rua Exemplo", number: "100", details: "Sala 1", district: "Centro", city: "São Paulo", state: "SP", zip: "01001000" },
    mainActivity: { id: 5611204, text: "Bares e outros estabelecimentos especializados em servir bebidas" },
    phones: [{ area: "11", number: "30000000" }],
    emails: [{ address: `contato+${base.toLowerCase()}@exemplo.test` }],
    company: { name: `EMPRESA FICTÍCIA ${base} LTDA`, simples: { optant: true, since: "2016-01-01" }, simei: { optant: false, since: null } },
    registrations: [
      { number: "110000000110", state: "SP", enabled: true, status: { id: 1, text: "Sem restrição" }, type: { id: 1, text: "IE Normal" } },
      { number: "220000000220", state: "RJ", enabled: true, status: { id: 1, text: "Sem restrição" }, type: { id: 1, text: "IE Substituto Tributário" } },
    ],
    ...over,
  };
}

async function mockLookup(taxId: string, purpose: LookupPurpose, cfg: ProviderConfig): Promise<ProviderResult> {
  const fiscal = purpose === "fiscal";
  const done = (o: Office, cost = 0): ProviderResult => ({ data: mapOffice(o, { fiscal, maxAgeDays: cfg.maxAgeDays }), cost, mode: "mock" });
  switch (taxId) {
    case MOCK_CNPJ.notFound:
      throw new ProviderError("not_found");
    case MOCK_CNPJ.credits:
      throw new ProviderError("credits");
    case MOCK_CNPJ.rateLimit:
      throw new ProviderError("rate_limit", 30);
    case MOCK_CNPJ.unavailable:
    case MOCK_CNPJ.timeout:
      throw new ProviderError("unavailable");
    case MOCK_CNPJ.branch:
      return done(mockOffice(taxId, { head: false, alias: "CHOPERIA FICTÍCIA FILIAL", address: { municipality: 3304557, street: "Avenida Teste", number: "200", details: null, district: "Copacabana", city: "Rio de Janeiro", state: "RJ", zip: "22000000" } }));
    case MOCK_CNPJ.stale:
      return done(mockOffice(taxId, { updated: new Date(Date.now() - 400 * 86_400_000).toISOString() }));
    case MOCK_CNPJ.inactive:
      return done(mockOffice(taxId, { status: { id: 8, text: "Baixada" }, statusDate: "2023-06-30" }));
    case MOCK_CNPJ.partial:
      return done(mockOffice(taxId, { alias: null, address: null, phones: [], emails: [], mainActivity: null }));
    default:
      return done(mockOffice(taxId), purpose === "basic" ? 0 : 0);
  }
}
