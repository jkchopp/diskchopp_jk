import { Column, eq, getTableName, is, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { DEFAULT_CREDIT_POLICY, type CreditPolicy } from "@/domain/payments";
import { isISODate } from "@/domain/dates";
import type { Tx } from "../db/client";
import { companySettings, idempotencyKeys } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";

export interface RoutePrefs {
  startAddress: string;
  startLat: number;
  startLng: number;
  startTime: string;
  speedKmh: number;
  defaultServiceMinutes: number;
}

export interface CrmPrefs {
  contactWeekdays: number[];
  orderCutoffWeekday: number;
  orderCutoffTime: string;
  routeWeekday: number;
}

export const DEFAULT_ROUTE_PREFS: RoutePrefs = {
  startAddress: "Depósito JK CHOPP",
  startLat: -23.5505,
  startLng: -46.6333,
  startTime: "07:30",
  speedKmh: 30,
  defaultServiceMinutes: 20,
};

export const DEFAULT_CRM_PREFS: CrmPrefs = {
  contactWeekdays: [2, 4],
  orderCutoffWeekday: 4,
  orderCutoffTime: "22:00",
  routeWeekday: 5,
};

export type Settings = typeof companySettings.$inferSelect & {
  creditPolicy: CreditPolicy;
  routePrefs: RoutePrefs;
  crmPrefs: CrmPrefs;
};

export async function loadSettings(tx: Tx): Promise<Settings> {
  const [row] = await tx.select().from(companySettings).where(eq(companySettings.id, 1));
  if (!row) throw new NotFoundError("Configurações da empresa não inicializadas. Rode o seed.");
  return {
    ...row,
    creditPolicy: { ...DEFAULT_CREDIT_POLICY, ...(row.creditPolicy as Partial<CreditPolicy>) },
    routePrefs: { ...DEFAULT_ROUTE_PREFS, ...(row.routePrefs as Partial<RoutePrefs>) },
    crmPrefs: { ...DEFAULT_CRM_PREFS, ...(row.crmPrefs as Partial<CrmPrefs>) },
  };
}

/**
 * Executa `fn` uma única vez por chave. Repetições (duplo clique, reenvio)
 * retornam o resultado gravado. A chave é reservada na mesma transação.
 */
export async function once<T>(tx: Tx, key: string | null | undefined, operation: string, userId: string | null, fn: () => Promise<T>): Promise<{ result: T; replayed: boolean }> {
  if (!key) return { result: await fn(), replayed: false };
  if (key.length > 120) throw new ValidationError("Chave de idempotência inválida");
  const fullKey = `${operation}:${key}`;
  const inserted = await tx
    .insert(idempotencyKeys)
    .values({ key: fullKey, operation, userId })
    .onConflictDoNothing()
    .returning({ key: idempotencyKeys.key });
  if (inserted.length === 0) {
    // Aguarda a transação concorrente e devolve o resultado gravado.
    const [row] = await tx.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, fullKey)).for("update");
    return { result: (row?.result ?? null) as T, replayed: true };
  }
  const result = await fn();
  await tx
    .update(idempotencyKeys)
    .set({ result: (result ?? null) as never })
    .where(eq(idempotencyKeys.key, fullKey));
  return { result, replayed: false };
}

export function zodFieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const k = issue.path.join(".");
    if (!out[k]) out[k] = issue.message;
  }
  return out;
}

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw new ValidationError("Verifique os campos destacados.", zodFieldErrors(r.error));
  return r.data;
}

export const zDate = z.string().refine(isISODate, "Data inválida");
export const zOptDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || isISODate(v), "Data inválida");
export const zTime = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), "Hora inválida (HH:MM)");
export const zUuid = z.string().uuid("Seleção inválida");
export const zOptUuid = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || z.string().uuid().safeParse(v).success, "Seleção inválida");
export const zText = (max = 500) => z.string().trim().max(max, `Máximo de ${max} caracteres`);
export const zCents = z.number().int("Valor inválido").min(0, "Valor não pode ser negativo").max(1_000_000_000);

export function digits(s: string | null | undefined): string {
  return (s ?? "").replace(/\D/g, "");
}

export function ilikeTerm(q: string): string {
  return `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
}

export async function lockRow(tx: Tx, table: string, id: string) {
  await tx.execute(sql`select 1 from ${sql.raw(`app.${table}`)} where id = ${id} for update`);
}

export type Page<T> = { rows: T[]; total: number; page: number; pageSize: number };

export function pageParams(page?: number, pageSize = 25) {
  const p = Math.max(1, Math.floor(page ?? 1));
  return { page: p, pageSize, offset: (p - 1) * pageSize };
}

/**
 * Referência totalmente qualificada a uma coluna ("app"."tabela"."coluna").
 * Obrigatória em subconsultas correlacionadas: em selects de uma só tabela o
 * Drizzle emite apenas "coluna", que dentro da subconsulta se ligaria à tabela interna.
 */
export function q(col: unknown): SQL | unknown {
  if (!is(col, Column)) return col;
  return sql.raw(`"app"."${getTableName(col.table)}"."${col.name}"`);
}
