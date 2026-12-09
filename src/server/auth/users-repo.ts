import "server-only";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { isPermission, type Permission } from "@/domain/permissions";
import type { SessionUser } from "../context";
import { withSystem } from "../db/client";
import { authCredentials, invitations, loginAttempts, roles, sessions, users } from "../db/schema";
import { hashToken, newToken } from "./password";

/** Carrega o usuário ativo com as permissões vigentes do perfil (sempre do banco). */
export async function loadSessionUser(userId: string): Promise<SessionUser | null> {
  return withSystem(async (tx) => {
    const [row] = await tx
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        status: users.status,
        theme: users.theme,
        isDemo: users.isDemo,
        roleKey: roles.key,
        roleName: roles.name,
        privileged: roles.privileged,
        permissions: roles.permissions,
      })
      .from(users)
      .innerJoin(roles, eq(roles.id, users.roleId))
      .where(eq(users.id, userId));
    if (!row || row.status !== "active") return null;
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      roleKey: row.roleKey,
      roleName: row.roleName,
      privileged: row.privileged,
      permissions: row.permissions.filter(isPermission) as Permission[],
      theme: row.theme,
      isDemo: row.isDemo,
    };
  });
}

export async function findCredentialsByEmail(email: string) {
  return withSystem(async (tx) => {
    const [row] = await tx
      .select({ id: users.id, status: users.status, isDemo: users.isDemo, hash: authCredentials.passwordHash })
      .from(users)
      .leftJoin(authCredentials, eq(authCredentials.userId, users.id))
      .where(sql`lower(${users.email}) = lower(${email})`);
    return row ?? null;
  });
}

export async function findUserByAuthId(authUserId: string, email: string | undefined) {
  return withSystem(async (tx) => {
    const [byId] = await tx.select({ id: users.id }).from(users).where(eq(users.authUserId, authUserId));
    if (byId) return byId.id;
    if (!email) return null;
    // Primeiro acesso via convite: vincula pelo e-mail cadastrado internamente.
    const [byEmail] = await tx
      .select({ id: users.id, authUserId: users.authUserId })
      .from(users)
      .where(sql`lower(${users.email}) = lower(${email})`);
    if (!byEmail || byEmail.authUserId) return null;
    await tx.update(users).set({ authUserId, status: sql`case when ${users.status} = 'invited' then 'active' else ${users.status} end` }).where(eq(users.id, byEmail.id));
    return byEmail.id;
  });
}

// ─── Limitação de tentativas ───
const WINDOW_MIN = 15;
const MAX_FAILURES = 5;

export async function isRateLimited(keys: string[]): Promise<boolean> {
  return withSystem(async (tx) => {
    for (const key of keys) {
      const [r] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(loginAttempts)
        .where(and(eq(loginAttempts.key, key), eq(loginAttempts.success, false), gt(loginAttempts.createdAt, sql`now() - make_interval(mins => ${WINDOW_MIN})`)));
      if ((r?.n ?? 0) >= MAX_FAILURES) return true;
    }
    return false;
  });
}

export async function recordAttempt(keys: string[], success: boolean) {
  await withSystem(async (tx) => {
    await tx.insert(loginAttempts).values(keys.map((key) => ({ key, success })));
    if (success) {
      await tx.delete(loginAttempts).where(and(inArray(loginAttempts.key, keys), eq(loginAttempts.success, false)));
    }
  });
}

// ─── Sessões locais ───
export const SESSION_HOURS = 12;

export async function createSession(userId: string, userAgent: string | null): Promise<string> {
  const token = newToken();
  await withSystem(async (tx) => {
    await tx.insert(sessions).values({
      tokenHash: hashToken(token),
      userId,
      expiresAt: new Date(Date.now() + SESSION_HOURS * 3600 * 1000),
      userAgent: userAgent?.slice(0, 200) ?? null,
    });
    await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));
  });
  return token;
}

export async function resolveSession(token: string): Promise<string | null> {
  return withSystem(async (tx) => {
    const [s] = await tx
      .select({ id: sessions.id, userId: sessions.userId, lastSeenAt: sessions.lastSeenAt })
      .from(sessions)
      .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())));
    if (!s) return null;
    if (Date.now() - s.lastSeenAt.getTime() > 5 * 60000) {
      await tx.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, s.id));
    }
    return s.userId;
  });
}

export async function revokeSession(token: string) {
  await withSystem((tx) => tx.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.tokenHash, hashToken(token))));
}

export async function revokeAllSessions(userId: string) {
  await withSystem((tx) =>
    tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt))),
  );
}

// ─── Convites e redefinição ───
export async function createInviteToken(userId: string, purpose: "invite" | "reset", createdBy: string | null): Promise<string> {
  const token = newToken();
  await withSystem(async (tx) => {
    await tx
      .update(invitations)
      .set({ usedAt: new Date() })
      .where(and(eq(invitations.userId, userId), isNull(invitations.usedAt)));
    await tx.insert(invitations).values({
      userId,
      purpose,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + (purpose === "invite" ? 72 : 2) * 3600 * 1000),
      createdBy,
    });
  });
  return token;
}

export async function consumeInviteToken(token: string, passwordHash: string): Promise<string | null> {
  return withSystem(async (tx) => {
    const [inv] = await tx
      .select()
      .from(invitations)
      .where(and(eq(invitations.tokenHash, hashToken(token)), isNull(invitations.usedAt), gt(invitations.expiresAt, new Date())))
      .for("update");
    if (!inv) return null;
    const [u] = await tx.select({ status: users.status }).from(users).where(eq(users.id, inv.userId));
    if (!u || u.status === "inactive") return null;
    await tx.update(invitations).set({ usedAt: new Date() }).where(eq(invitations.id, inv.id));
    await tx
      .insert(authCredentials)
      .values({ userId: inv.userId, passwordHash })
      .onConflictDoUpdate({ target: authCredentials.userId, set: { passwordHash, updatedAt: new Date() } });
    await tx.update(users).set({ status: "active" }).where(eq(users.id, inv.userId));
    await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, inv.userId), isNull(sessions.revokedAt)));
    return inv.userId;
  });
}

export async function peekInviteToken(token: string) {
  return withSystem(async (tx) => {
    const [inv] = await tx
      .select({ purpose: invitations.purpose, name: users.name, email: users.email })
      .from(invitations)
      .innerJoin(users, eq(users.id, invitations.userId))
      .where(and(eq(invitations.tokenHash, hashToken(token)), isNull(invitations.usedAt), gt(invitations.expiresAt, new Date())));
    return inv ?? null;
  });
}
