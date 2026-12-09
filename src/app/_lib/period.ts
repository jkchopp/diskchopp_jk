import { addDays, isISODate, monthRange, todayISO } from "@/domain/dates";

/** Período dos filtros (padrão: mês corrente em America/Sao_Paulo). */
export function periodFrom(sp: { from?: string; to?: string }) {
  const today = todayISO();
  const [y, m] = today.split("-").map(Number);
  const month = monthRange(y, m);
  const from = sp.from && isISODate(sp.from) ? sp.from : month.from;
  const to = sp.to && isISODate(sp.to) ? sp.to : month.to;
  return from <= to ? { from, to } : { from: to, to: from };
}

export function lastDays(n: number) {
  const today = todayISO();
  return { from: addDays(today, -n + 1), to: today };
}

export function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "" && v !== false) q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}
