import { asc, eq, ne } from "drizzle-orm";
import { checkTaxId, cleanTaxId } from "@/domain/tax-id";
import type { RegistryInfo } from "@/domain/registry";
import { registryFromLookup } from "./cnpj";
import { z } from "zod";
import { ALL_PERMISSIONS, isPermission } from "@/domain/permissions";
import { audit } from "../audit";
import { requirePerm, type Ctx } from "../context";
import { withUser } from "../db/client";
import { companySettings, financeCategories, financialAccounts, roles } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { loadSettings, parseInput, zText } from "./common";

export async function getSettings(ctx: Ctx) {
  return withUser(ctx.user.id, (tx) => loadSettings(tx));
}

const MAX_LOGO_BYTES = 300 * 1024;

/** Valida tamanho e conteúdo real (assinatura) do logotipo. */
export function validateLogoDataUrl(dataUrl: string): string {
  const m = /^data:(image\/(png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw new ValidationError("Logotipo deve ser PNG ou JPEG.", { logo: "Formato não suportado" });
  const buf = Buffer.from(m[3], "base64");
  if (buf.length > MAX_LOGO_BYTES) throw new ValidationError("Logotipo acima de 300 KB.", { logo: "Arquivo muito grande" });
  const isPng = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if ((m[2] === "png" && !isPng) || (m[2] === "jpeg" && !isJpeg)) {
    throw new ValidationError("Conteúdo do arquivo não corresponde a uma imagem válida.", { logo: "Arquivo inválido" });
  }
  return dataUrl;
}

const bpsMap = z.record(z.string().regex(/^\d+$/), z.number().int().min(0).max(5000));

const settingsSchema = z.object({
  legalName: zText(200).min(2, "Informe a razão social"),
  tradeName: zText(120).min(2, "Informe o nome fantasia"),
  document: zText(30),
  /** Consulta de CNPJ confirmada pelo administrador (dados lidos do servidor). */
  registryLookupId: z.string().uuid().nullish(),
  stateRegistration: zText(30).nullish(),
  address: zText(300),
  city: zText(100),
  state: zText(2),
  zip: zText(12),
  phone: zText(30),
  email: z.union([z.literal(""), z.string().email("E-mail inválido")]),
  website: zText(200),
  pixKey: zText(140),
  pixKeyType: z.enum(["cnpj", "cpf", "email", "phone", "random"]),
  minMarginBps: z.number().int().min(0).max(9000),
  boletoDefaultDays: z.number().int().min(0).max(120),
  containersEnabled: z.boolean(),
  allowNegativeStock: z.boolean(),
  creditPolicy: z.object({
    thresholdCents: z.number().int().min(0),
    maxInstallmentsBelow: z.number().int().min(1).max(24),
    maxInstallmentsAbove: z.number().int().min(1).max(24),
    maxInstallments: z.number().int().min(1).max(24),
    interestBps: bpsMap,
    creditFeeBps: bpsMap,
    debitFeeBps: z.number().int().min(0).max(5000).nullable(),
    settlementDaysCredit: z.number().int().min(0).max(60),
    settlementDaysDebit: z.number().int().min(0).max(60),
  }),
  routePrefs: z.object({
    startAddress: zText(200),
    startLat: z.number().min(-90).max(90),
    startLng: z.number().min(-180).max(180),
    startTime: z.string().regex(/^\d{2}:\d{2}$/),
    speedKmh: z.number().min(5).max(120),
    defaultServiceMinutes: z.number().int().min(1).max(240),
  }),
  crmPrefs: z.object({
    contactWeekdays: z.array(z.number().int().min(0).max(6)),
    orderCutoffWeekday: z.number().int().min(0).max(6),
    orderCutoffTime: z.string().regex(/^\d{2}:\d{2}$/),
    routeWeekday: z.number().int().min(0).max(6),
  }),
  logoData: z.string().nullable().optional(),
});

export type SettingsInput = z.infer<typeof settingsSchema>;

export async function updateSettings(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "settings.edit");
  const { registryLookupId, stateRegistration, ...data } = parseInput(settingsSchema, input);
  if (data.logoData) validateLogoDataUrl(data.logoData);
  data.document = cleanTaxId(data.document);
  return withUser(ctx.user.id, async (tx) => {
    const before = await loadSettings(tx);
    let registry: RegistryInfo | null | undefined;
    if (data.document && data.document !== before.document) {
      const c = checkTaxId(data.document, "cnpj");
      if (!c.ok) throw new ValidationError(c.message, { document: c.message });
    }
    if (registryLookupId) registry = (await registryFromLookup(tx, ctx, registryLookupId, data.document, stateRegistration)).info;
    else if (data.document !== before.document) registry = data.document ? { source: "manual", verification: "check_digit" } : null;
    await tx
      .update(companySettings)
      .set({ ...data, ...(registry !== undefined ? { registry } : {}), logoData: data.logoData === undefined ? before.logoData : data.logoData, updatedAt: new Date(), updatedBy: ctx.user.id })
      .where(eq(companySettings.id, 1));
    await audit(tx, ctx, {
      action: "settings.update",
      entity: "company_settings",
      entityId: "1",
      data: {
        minMarginBps: [before.minMarginBps, data.minMarginBps],
        creditPolicyChanged: JSON.stringify(before.creditPolicy) !== JSON.stringify(data.creditPolicy),
        pixKeyChanged: before.pixKey !== data.pixKey,
        registryLookupId: registryLookupId ?? null,
      },
    });
  });
}

// ─── Contas e categorias ───
export async function listAccounts(ctx: Ctx) {
  return withUser(ctx.user.id, (tx) => tx.select().from(financialAccounts).orderBy(asc(financialAccounts.name)));
}

const accountSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  name: zText(80).min(2, "Informe o nome"),
  kind: z.enum(["cash", "bank", "wallet", "acquirer"]),
  active: z.boolean(),
  openingBalanceCents: z.number().int(),
  isDefaultFor: z.array(z.enum(["pix", "cash", "debit", "credit", "boleto", "transfer"])).default([]),
});

export async function saveAccount(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "finance.edit");
  const d = parseInput(accountSchema, input);
  return withUser(ctx.user.id, async (tx) => {
    if (d.id) {
      await tx.update(financialAccounts).set({ name: d.name, kind: d.kind, active: d.active, openingBalanceCents: d.openingBalanceCents, isDefaultFor: d.isDefaultFor }).where(eq(financialAccounts.id, d.id));
      await audit(tx, ctx, { action: "account.update", entity: "financial_accounts", entityId: d.id });
      return d.id;
    }
    const [row] = await tx.insert(financialAccounts).values({ name: d.name, kind: d.kind, active: d.active, openingBalanceCents: d.openingBalanceCents, isDefaultFor: d.isDefaultFor }).returning({ id: financialAccounts.id });
    await audit(tx, ctx, { action: "account.create", entity: "financial_accounts", entityId: row.id });
    return row.id;
  });
}

export async function listCategories(ctx: Ctx) {
  return withUser(ctx.user.id, (tx) => tx.select().from(financeCategories).orderBy(asc(financeCategories.kind), asc(financeCategories.name)));
}

export async function saveCategory(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "finance.edit");
  const d = parseInput(
    z.object({ id: z.string().uuid().optional().nullable(), name: zText(80).min(2, "Informe o nome"), kind: z.enum(["income", "expense"]), active: z.boolean().default(true) }),
    input,
  );
  return withUser(ctx.user.id, async (tx) => {
    if (d.id) {
      await tx.update(financeCategories).set({ name: d.name, kind: d.kind, active: d.active }).where(eq(financeCategories.id, d.id));
      return d.id;
    }
    const [row] = await tx.insert(financeCategories).values({ name: d.name, kind: d.kind }).returning({ id: financeCategories.id });
    return row.id;
  });
}

// ─── Perfis de acesso ───
export async function listRoles(ctx: Ctx) {
  return withUser(ctx.user.id, (tx) => tx.select().from(roles).where(ne(roles.key, "ponte")).orderBy(asc(roles.name)));
}

export async function saveRole(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "users.admin");
  const d = parseInput(
    z.object({
      id: z.string().uuid().optional().nullable(),
      name: zText(60).min(2, "Informe o nome do perfil"),
      privileged: z.boolean(),
      permissions: z.array(z.string()).refine((ps) => ps.every(isPermission), "Permissão desconhecida"),
      reason: zText(300).min(3, "Informe o motivo da alteração"),
    }),
    input,
  );
  return withUser(ctx.user.id, async (tx) => {
    const perms = ALL_PERMISSIONS.filter((p) => d.permissions.includes(p));
    if (d.id) {
      const [before] = await tx.select().from(roles).where(eq(roles.id, d.id));
      if (!before) throw new NotFoundError();
      if (before.key === "admin" && !perms.includes("users.admin")) {
        throw new ValidationError("O perfil Administração deve manter a permissão de administrar usuários.");
      }
      await tx.update(roles).set({ name: d.name, privileged: d.privileged, permissions: perms, updatedAt: new Date() }).where(eq(roles.id, d.id));
      await audit(tx, ctx, {
        action: "role.permissions_change",
        entity: "roles",
        entityId: d.id,
        reason: d.reason,
        data: {
          added: perms.filter((p) => !before.permissions.includes(p)),
          removed: before.permissions.filter((p) => !perms.includes(p as never)),
          privileged: [before.privileged, d.privileged],
        },
      });
      return d.id;
    }
    const key = `custom_${Date.now().toString(36)}`;
    const [row] = await tx.insert(roles).values({ key, name: d.name, privileged: d.privileged, permissions: perms }).returning({ id: roles.id });
    await audit(tx, ctx, { action: "role.create", entity: "roles", entityId: row.id, reason: d.reason, data: { permissions: perms } });
    return row.id;
  });
}
