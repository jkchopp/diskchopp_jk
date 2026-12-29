import "server-only";
import { z } from "zod";
import { ValidationError } from "@/server/errors";

/**
 * Consulta de CEP (BrasilAPI, com ViaCEP de reserva). Só o servidor chama as
 * fontes externas; a resposta bruta não vai para logs nem mensagens de erro.
 */
export interface CepResult {
  zip: string;
  street: string;
  district: string;
  city: string;
  state: string;
  /** Coordenadas aproximadas (centro da rua ou da cidade), quando a fonte informa. */
  lat: number | null;
  lng: number | null;
}

export function cleanCep(v: string): string {
  return String(v ?? "").replace(/\D/g, "");
}

export function formatCep(d: string): string {
  return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

// O acordo ortográfico tirou o trema: "Birigüi" → "Birigui".
const tidy = (s: unknown) => (typeof s === "string" ? s.replace(/ü/g, "u").replace(/Ü/g, "U").replace(/\s+/g, " ").trim() : "");

const coord = (v: unknown, lim: number) => {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n !== 0 && Math.abs(n) <= lim ? n : null;
};

const brasilApi = z.object({
  cep: z.string(),
  state: z.string(),
  city: z.string(),
  neighborhood: z.string().nullish(),
  street: z.string().nullish(),
  location: z.object({ coordinates: z.object({ latitude: z.unknown().optional(), longitude: z.unknown().optional() }).partial().nullish() }).partial().nullish(),
});

const viaCep = z.object({
  cep: z.string(),
  logradouro: z.string().nullish(),
  bairro: z.string().nullish(),
  localidade: z.string(),
  uf: z.string(),
});

async function getJson(url: string, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" }, cache: "no-store" });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

export async function lookupCep(raw: string, fetchJson = getJson): Promise<CepResult | null> {
  const cep = cleanCep(raw);
  if (cep.length !== 8) throw new ValidationError("CEP deve ter 8 números");
  let notFound = 0;
  try {
    const r = await fetchJson(`https://brasilapi.com.br/api/cep/v2/${cep}`, 6000);
    if (r.status === 404) notFound++;
    else {
      const p = brasilApi.safeParse(r.body);
      if (r.status === 200 && p.success) {
        const c = p.data.location?.coordinates;
        return {
          zip: formatCep(cep),
          street: tidy(p.data.street),
          district: tidy(p.data.neighborhood),
          city: tidy(p.data.city),
          state: tidy(p.data.state).toUpperCase().slice(0, 2),
          lat: coord(c?.latitude, 90),
          lng: coord(c?.longitude, 180),
        };
      }
    }
  } catch {
    /* tenta a reserva */
  }
  try {
    const r = await fetchJson(`https://viacep.com.br/ws/${cep}/json/`, 6000);
    const body = r.body as Record<string, unknown> | null;
    if (body && body.erro) notFound++;
    else {
      const p = viaCep.safeParse(body);
      if (r.status === 200 && p.success)
        return { zip: formatCep(cep), street: tidy(p.data.logradouro), district: tidy(p.data.bairro), city: tidy(p.data.localidade), state: tidy(p.data.uf).toUpperCase(), lat: null, lng: null };
    }
  } catch {
    /* sem reserva */
  }
  if (notFound) return null;
  throw new ValidationError("Consulta de CEP indisponível agora. Preencha o endereço manualmente.");
}
