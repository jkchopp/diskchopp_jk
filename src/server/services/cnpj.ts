import "server-only";
import { and, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { checkTaxId } from "@/domain/tax-id";
import { isActiveStatus, type RegistryData, type RegistryInfo } from "@/domain/registry";
import { audit } from "../audit";
import { can, requireAny, requirePerm, type Ctx } from "../context";
import { withUser, type Tx } from "../db/client";
import { cnpjLookups, customers } from "../db/schema";
import { ForbiddenError, ValidationError } from "../errors";
import { creditBalance as providerCredit, lookupOffice, providerConfig, ProviderError, type LookupPurpose, type ProviderConfig, type FetchLike } from "../cnpj/provider";
import { parseInput } from "./common";

const RATE_LIMITS: Record<LookupPurpose, number> = { basic: 12, fiscal: 3, online: 3 };
const REUSE_HOURS = 24;

const lookupSchema = z.object({
  taxId: z.string().max(40),
  purpose: z.enum(["basic", "fiscal", "online"]).default("basic"),
  context: z.enum(["customer", "settings"]).default("customer"),
  /** Cliente em edição (não conta como "já cadastrado"). */
  excludeCustomerId: z.string().uuid().nullish(),
  /** Pular a checagem do cadastro interno (atualização cadastral explícita). */
  skipInternal: z.boolean().default(false),
});

export interface ExistingCustomer {
  id: string;
  name: string;
  legalName: string;
  kind: string;
  document: string;
  phone: string;
  email: string;
  address: Record<string, unknown>;
  registeredAddress: Record<string, unknown>;
}

export type LookupErrorCode = "disabled" | "not_configured" | "not_found" | "credits" | "rate_limit" | "unavailable" | "invalid_response" | "too_many";

export type LookupOutcome =
  | { kind: "existing"; customers: ExistingCustomer[]; canUpdate: boolean }
  | { kind: "result"; lookupId: string; data: RegistryData; reused: boolean; lookedUpAt: string; mode: string; cost: number | null; needsReview: boolean }
  | { kind: "error"; code: LookupErrorCode; message: string; retryAfterSec: number | null; manualAllowed: true };

const ERROR_MESSAGES: Record<LookupErrorCode, string> = {
  disabled: "Consulta de CNPJ desativada neste ambiente. Preencha os dados manualmente.",
  not_configured: "O serviço de consulta de CNPJ precisa de configuração. Preencha os dados manualmente.",
  not_found: "CNPJ não localizado nesta consulta. Você pode continuar com o preenchimento manual.",
  credits: "Créditos de consulta de CNPJ esgotados. Avise o administrador; continue com o preenchimento manual.",
  rate_limit: "Muitas consultas ao serviço de CNPJ agora.",
  unavailable: "Serviço de consulta de CNPJ indisponível no momento. Seus dados foram mantidos: tente de novo ou continue manualmente.",
  invalid_response: "A consulta de CNPJ retornou dados incompletos ou divergentes. Continue com o preenchimento manual.",
  too_many: "Você fez muitas consultas de CNPJ em pouco tempo.",
};

function errorOutcome(code: LookupErrorCode, retryAfterSec: number | null = null): LookupOutcome {
  const wait = retryAfterSec ? ` Tente novamente em ${retryAfterSec} s.` : "";
  return { kind: "error", code, message: ERROR_MESSAGES[code] + wait, retryAfterSec, manualAllowed: true };
}

/** Consultas idênticas em andamento nesta instância compartilham a mesma chamada. */
const inflight = new Map<string, Promise<{ ok: true; r: Awaited<ReturnType<typeof lookupOffice>> } | { ok: false; e: ProviderError }>>();

function authorize(ctx: Ctx, context: "customer" | "settings", purpose: LookupPurpose) {
  if (context === "settings") requirePerm(ctx, "settings.edit");
  else requirePerm(ctx, "customers.registry_lookup", "Você não tem permissão para consultar CNPJ.");
  if (purpose !== "basic") requirePerm(ctx, "customers.registry_paid", "Consultas com custo extra exigem autorização (dados fiscais/atualização online).");
}

export async function findCustomersByDocument(tx: Tx, document: string, excludeId?: string | null): Promise<ExistingCustomer[]> {
  return tx
    .select({
      id: customers.id,
      name: customers.name,
      legalName: customers.legalName,
      kind: customers.kind,
      document: customers.document,
      phone: customers.phone,
      email: customers.email,
      address: customers.address,
      registeredAddress: customers.registeredAddress,
    })
    .from(customers)
    .where(and(eq(customers.document, document), isNull(customers.mergedIntoId), excludeId ? ne(customers.id, excludeId) : undefined))
    .limit(5) as Promise<ExistingCustomer[]>;
}

export async function lookupCnpj(ctx: Ctx, input: unknown, deps: { cfg?: ProviderConfig; fetch?: FetchLike } = {}): Promise<LookupOutcome> {
  const d = parseInput(lookupSchema, input);
  authorize(ctx, d.context, d.purpose);
  const check = checkTaxId(d.taxId, "cnpj");
  if (!check.ok) throw new ValidationError(check.message, { document: check.message });
  const taxId = check.value;
  if (d.skipInternal && d.context === "customer") requirePerm(ctx, "customers.edit", "Atualizar dados cadastrais exige permissão de edição de clientes.");

  // 1) Cadastro interno primeiro (respeita o escopo de acesso via RLS): sem débito.
  if (d.context === "customer" && !d.skipInternal) {
    const existing = await withUser(ctx.user.id, (tx) => findCustomersByDocument(tx, taxId, d.excludeCustomerId));
    if (existing.length) return { kind: "existing", customers: existing, canUpdate: can(ctx, "customers.edit") && can(ctx, "customers.registry_lookup") };
  }

  const cfg = deps.cfg ?? providerConfig();
  if (cfg.mode === "disabled") return errorOutcome("disabled");

  return withUser(ctx.user.id, async (tx) => {
    // 2) Limite por usuário e operação (vale entre instâncias: conta no banco).
    const since = new Date(Date.now() - 60_000);
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(cnpjLookups)
      .where(and(eq(cnpjLookups.userId, ctx.user.id), eq(cnpjLookups.purpose, d.purpose), gte(cnpjLookups.createdAt, since)));
    if (n >= RATE_LIMITS[d.purpose]) return errorOutcome("too_many", 60);

    // 3) Reaproveita consulta recente do mesmo CNPJ (sem novo débito), exceto atualização online.
    if (d.purpose !== "online") {
      const purposes: LookupPurpose[] = d.purpose === "fiscal" ? ["fiscal"] : ["basic", "fiscal", "online"];
      const [recent] = await tx
        .select()
        .from(cnpjLookups)
        .where(
          and(
            eq(cnpjLookups.taxId, taxId),
            inArray(cnpjLookups.outcome, ["found"]),
            inArray(cnpjLookups.purpose, purposes),
            eq(cnpjLookups.mode, cfg.mode),
            gte(cnpjLookups.createdAt, new Date(Date.now() - REUSE_HOURS * 3_600_000)),
          ),
        )
        .orderBy(desc(cnpjLookups.createdAt))
        .limit(1);
      if (recent?.result) {
        const [row] = await tx
          .insert(cnpjLookups)
          .values({ userId: ctx.user.id, taxId, mode: cfg.mode, purpose: d.purpose, outcome: "reused", result: recent.result, dataUpdatedAt: recent.dataUpdatedAt, stale: recent.stale, cost: 0 })
          .returning({ id: cnpjLookups.id, createdAt: cnpjLookups.createdAt });
        const data = recent.result;
        if (d.purpose === "basic") delete data.fiscal;
        return { kind: "result", lookupId: row.id, data, reused: true, lookedUpAt: recent.createdAt.toISOString(), mode: cfg.mode, cost: 0, needsReview: isActiveStatus(data.status) === false };
      }
    }

    // 4) Chamada externa (deduplicada por CNPJ + finalidade + modo).
    const key = `${cfg.mode}:${d.purpose}:${taxId}`;
    let p = inflight.get(key);
    if (!p) {
      p = lookupOffice(taxId, d.purpose, cfg, deps.fetch)
        .then((r) => ({ ok: true as const, r }))
        .catch((e) => ({ ok: false as const, e: e instanceof ProviderError ? e : new ProviderError("unavailable") }))
        .finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    const res = await p;
    if (!res.ok) {
      const code = res.e.code === "bad_request" ? "invalid_response" : res.e.code;
      await tx.insert(cnpjLookups).values({ userId: ctx.user.id, taxId, mode: cfg.mode, purpose: d.purpose, outcome: code === "not_found" ? "not_found" : "error" });
      await audit(tx, ctx, { action: "cnpj.lookup", entity: "cnpj_lookups", data: { purpose: d.purpose, mode: cfg.mode, outcome: code } });
      return errorOutcome(code, res.e.retryAfterSec);
    }
    const { data, cost, mode } = res.r;
    const [row] = await tx
      .insert(cnpjLookups)
      .values({ userId: ctx.user.id, taxId, mode, purpose: d.purpose, outcome: "found", result: data, dataUpdatedAt: data.updated ? new Date(data.updated) : null, stale: data.stale, cost })
      .returning({ id: cnpjLookups.id, createdAt: cnpjLookups.createdAt });
    await audit(tx, ctx, { action: "cnpj.lookup", entity: "cnpj_lookups", entityId: row.id, data: { purpose: d.purpose, mode, outcome: "found", cost } });
    return { kind: "result", lookupId: row.id, data, reused: false, lookedUpAt: row.createdAt.toISOString(), mode, cost, needsReview: isActiveStatus(data.status) === false };
  });
}

/**
 * Monta os metadados cadastrais a partir de uma consulta registrada no servidor
 * (o cliente só envia o id; os dados vêm do banco, não do navegador).
 */
export async function registryFromLookup(tx: Tx, ctx: Ctx, lookupId: string, document: string, stateRegistration?: string | null): Promise<{ info: RegistryInfo; data: RegistryData }> {
  const [l] = await tx.select().from(cnpjLookups).where(eq(cnpjLookups.id, lookupId));
  if (!l || !l.result || (l.outcome !== "found" && l.outcome !== "reused")) throw new ValidationError("Consulta de CNPJ não encontrada. Consulte novamente.");
  if (l.userId !== ctx.user.id) throw new ForbiddenError("Consulta de CNPJ de outro usuário.");
  if (l.taxId !== document) throw new ValidationError("O CNPJ do formulário mudou depois da consulta. Consulte novamente.", { document: "Consulte novamente" });
  const data = l.result;
  const regs = data.fiscal?.registrations ?? [];
  const ie = stateRegistration && regs.some((r) => r.number === stateRegistration) ? stateRegistration : null;
  return {
    data,
    info: {
      source: "cnpja",
      verification: "found",
      mode: l.mode,
      lookupId: l.id,
      lookedUpAt: l.createdAt.toISOString(),
      dataUpdatedAt: data.updated,
      stale: data.stale,
      head: data.head,
      status: data.status,
      statusDate: data.statusDate,
      mainActivity: data.mainActivity,
      municipality: data.address.municipality,
      fiscal: data.fiscal,
      stateRegistration: ie,
      needsReview: isActiveStatus(data.status) === false,
    },
  };
}

let creditCache: { at: number; value: Awaited<ReturnType<typeof providerCredit>> } | null = null;

/** Saldo de créditos (só administrador; sob demanda, cache curto). */
export async function cnpjCredit(ctx: Ctx, deps: { cfg?: ProviderConfig; fetch?: FetchLike } = {}) {
  requirePerm(ctx, "users.admin");
  requireAny(ctx, ["settings.edit"]);
  const cfg = deps.cfg ?? providerConfig();
  if (creditCache && Date.now() - creditCache.at < 60_000 && !deps.cfg) return { mode: cfg.mode, ...creditCache.value, cached: true };
  try {
    const value = await providerCredit(cfg, deps.fetch);
    if (!deps.cfg) creditCache = { at: Date.now(), value };
    return { mode: cfg.mode, ...value, cached: false };
  } catch (e) {
    const code = e instanceof ProviderError ? e.code : "unavailable";
    return { mode: cfg.mode, total: null, parts: {}, cached: false, error: ERROR_MESSAGES[(code === "bad_request" ? "invalid_response" : code) as LookupErrorCode] };
  }
}

export function cnpjModeInfo() {
  const cfg = providerConfig();
  return { mode: cfg.mode, maxAgeDays: cfg.maxAgeDays, maxStaleDays: cfg.maxStaleDays };
}
