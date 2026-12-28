import { PONTE_USER_ID } from "../ponte/ids";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "../audit";
import { getAuthProvider } from "../auth/provider";
import { requirePerm, type Ctx } from "../context";
import { withUser } from "../db/client";
import { roles, users } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { parseInput, zText } from "./common";

export async function listUsers(ctx: Ctx) {
  return withUser(ctx.user.id, (tx) =>
    tx
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        sector: users.sector,
        jobTitle: users.jobTitle,
        status: users.status,
        roleId: users.roleId,
        roleName: roles.name,
        roleKey: roles.key,
        lastLoginAt: users.lastLoginAt,
        isDemo: users.isDemo,
      })
      .from(users)
      .innerJoin(roles, eq(roles.id, users.roleId))
      .where(ne(users.id, PONTE_USER_ID))
      .orderBy(asc(users.name)),
  );
}

/** Pessoas ativas para seleção (entregador, responsável). Dados mínimos. */
export async function listActivePeople(ctx: Ctx, roleKeys?: string[]) {
  return withUser(ctx.user.id, async (tx) => {
    const rows = await tx
      .select({ id: users.id, name: users.name, roleKey: roles.key })
      .from(users)
      .innerJoin(roles, eq(roles.id, users.roleId))
      .where(and(eq(users.status, "active"), ne(users.id, PONTE_USER_ID)))
      .orderBy(asc(users.name));
    return roleKeys ? rows.filter((r) => roleKeys.includes(r.roleKey)) : rows;
  });
}

const userSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  name: zText(120).min(2, "Informe o nome"),
  email: z.string().trim().toLowerCase().email("E-mail inválido"),
  sector: zText(80),
  jobTitle: zText(80),
  roleId: z.string().uuid("Selecione o perfil"),
});

export async function saveUser(ctx: Ctx, input: unknown): Promise<{ id: string; inviteLink?: string; emailed?: boolean }> {
  requirePerm(ctx, "users.admin");
  const d = parseInput(userSchema, input);
  const result = await withUser(ctx.user.id, async (tx) => {
    const [dup] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${d.email}`);
    if (dup && dup.id !== d.id) throw new ValidationError("E-mail já cadastrado.", { email: "Já existe usuário com este e-mail" });
    if (d.id) {
      const [before] = await tx.select().from(users).where(eq(users.id, d.id));
      if (!before) throw new NotFoundError();
      if (before.id === ctx.user.id && before.roleId !== d.roleId) {
        throw new ValidationError("Você não pode alterar o próprio perfil de acesso.");
      }
      await tx.update(users).set({ name: d.name, email: d.email, sector: d.sector, jobTitle: d.jobTitle, roleId: d.roleId, updatedAt: new Date() }).where(eq(users.id, d.id));
      await audit(tx, ctx, {
        action: before.roleId !== d.roleId ? "user.role_change" : "user.update",
        entity: "users",
        entityId: d.id,
        data: before.roleId !== d.roleId ? { fromRole: before.roleId, toRole: d.roleId } : null,
      });
      return { id: d.id, created: false };
    }
    const [row] = await tx.insert(users).values({ ...d, id: undefined, status: "invited" }).returning({ id: users.id });
    await audit(tx, ctx, { action: "user.invite", entity: "users", entityId: row.id, data: { roleId: d.roleId } });
    return { id: row.id, created: true };
  });
  if (!result.created) return { id: result.id };
  const provider = await getAuthProvider();
  const inv = await provider.invite({ id: result.id, email: d.email, name: d.name }, ctx.user.id);
  return { id: result.id, inviteLink: inv.link, emailed: inv.emailed };
}

export async function setUserStatus(ctx: Ctx, userId: string, active: boolean, reason: string) {
  requirePerm(ctx, "users.admin");
  if (userId === ctx.user.id) throw new ValidationError("Você não pode desativar a própria conta.");
  if (!reason || reason.trim().length < 3) throw new ValidationError("Informe o motivo.", { reason: "Obrigatório" });
  const target = await withUser(ctx.user.id, async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId));
    if (!u) throw new NotFoundError();
    await tx
      .update(users)
      .set({ status: active ? (u.status === "inactive" ? "active" : u.status) : "inactive", deactivatedAt: active ? null : new Date(), updatedAt: new Date() })
      .where(eq(users.id, userId));
    await audit(tx, ctx, { action: active ? "user.activate" : "user.deactivate", entity: "users", entityId: userId, reason });
    return u;
  });
  if (!active) {
    const provider = await getAuthProvider();
    await provider.revokeUser(userId, target.authUserId);
  }
}

export async function resetUserAccess(ctx: Ctx, userId: string) {
  requirePerm(ctx, "users.admin");
  const u = await withUser(ctx.user.id, async (tx) => {
    const [row] = await tx.select().from(users).where(eq(users.id, userId));
    if (!row) throw new NotFoundError();
    await audit(tx, ctx, { action: "user.reset_access", entity: "users", entityId: userId });
    return row;
  });
  const provider = await getAuthProvider();
  return provider.requestReset({ id: u.id, email: u.email }, ctx.user.id);
}

/** Recuperação de MFA: remove autenticadores (Supabase) após conferência de identidade. */
export async function resetUserMfa(ctx: Ctx, userId: string, reason: string) {
  requirePerm(ctx, "users.admin");
  if (!reason?.trim() || reason.trim().length < 3) throw new ValidationError("Informe como a identidade foi conferida.", { reason: "Obrigatório" });
  const u = await withUser(ctx.user.id, async (tx) => {
    const [row] = await tx.select().from(users).where(eq(users.id, userId));
    if (!row) throw new NotFoundError();
    await audit(tx, ctx, { action: "user.reset_mfa", entity: "users", entityId: userId, reason });
    return row;
  });
  const provider = await getAuthProvider();
  if (provider.kind !== "supabase") return { applied: false };
  if (!u.authUserId) throw new ValidationError("Usuário ainda não ativou o acesso.");
  const { adminResetMfa } = await import("../auth/supabase");
  await adminResetMfa(u.authUserId);
  return { applied: true };
}

export async function setMyTheme(ctx: Ctx, theme: string) {
  if (!["light", "dark", "system"].includes(theme)) throw new ValidationError("Tema inválido");
  await withUser(ctx.user.id, (tx) => tx.update(users).set({ theme }).where(eq(users.id, ctx.user.id)));
}
