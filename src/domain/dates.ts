/**
 * Datas do DISK CHOPP.
 *
 * - "Data de calendário" (vencimento, data do pedido, data do evento) é uma
 *   string ISO `YYYY-MM-DD`, sem fuso, armazenada como `date` no banco.
 * - "Instante" (pagamento registrado, movimentação) é um Date/timestamptz.
 * - Exibição e fechamento de períodos usam America/Sao_Paulo.
 */

export const TIMEZONE = "America/Sao_Paulo";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isISODate(s: unknown): s is string {
  if (typeof s !== "string" || !ISO_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Data de calendário atual em São Paulo. */
export function todayISO(now: Date = new Date()): string {
  return toZonedISODate(now);
}

export function toZonedISODate(instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Hora local HH:MM em São Paulo. */
export function toZonedTime(instant: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(instant);
}

/** Soma dias corridos a uma data de calendário. */
export function addDays(date: string, days: number): string {
  if (!isISODate(date)) throw new Error(`Data inválida: ${date}`);
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function diffDays(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00Z`).getTime();
  const b = new Date(`${to}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86400000);
}

/** Deslocamento (minutos) de São Paulo em relação ao UTC para um instante. */
function tzOffsetMinutes(instant: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUTC = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUTC - instant.getTime()) / 60000);
}

/** Converte data + hora locais de São Paulo para instante UTC. */
export function zonedToInstant(date: string, time = "00:00"): Date {
  if (!isISODate(date)) throw new Error(`Data inválida: ${date}`);
  if (!/^\d{2}:\d{2}$/.test(time)) throw new Error(`Hora inválida: ${time}`);
  const guess = new Date(`${date}T${time}:00Z`);
  const offset = tzOffsetMinutes(guess);
  const instant = new Date(guess.getTime() - offset * 60000);
  const offset2 = tzOffsetMinutes(instant);
  return offset2 === offset ? instant : new Date(guess.getTime() - offset2 * 60000);
}

/** Intervalo [início, fim) em instantes para um período de datas de calendário inclusivo. */
export function periodToInstants(from: string, to: string): { start: Date; end: Date } {
  return { start: zonedToInstant(from), end: zonedToInstant(addDays(to, 1)) };
}

export function formatDateBR(date: string | null | undefined): string {
  if (!date) return "—";
  const [y, m, d] = date.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export function formatDateTimeBR(instant: Date | string | null | undefined): string {
  if (!instant) return "—";
  const d = typeof instant === "string" ? new Date(instant) : instant;
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function monthRange(year: number, month: number): { from: string; to: string } {
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from, to: `${year}-${String(month).padStart(2, "0")}-${String(last).padStart(2, "0")}` };
}

export function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

export const WEEKDAYS_PT = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
