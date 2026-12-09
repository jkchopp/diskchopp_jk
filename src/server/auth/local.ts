import "server-only";
import { cookies } from "next/headers";
import type { AuthProvider } from "./provider";
import { demoModeEnabled } from "./provider";
import { verifyPassword } from "./password";
import {
  createInviteToken,
  createSession,
  findCredentialsByEmail,
  isRateLimited,
  recordAttempt,
  resolveSession,
  revokeAllSessions,
  revokeSession,
  SESSION_HOURS,
} from "./users-repo";

export const SESSION_COOKIE = process.env.NODE_ENV === "production" ? "__Host-dc_session" : "dc_session";

function appUrl() {
  return process.env.APP_URL ?? "http://localhost:3000";
}

export const localAuthProvider: AuthProvider = {
  kind: "local",

  async currentUserId() {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!token) return null;
    return resolveSession(token);
  },

  async signIn(email, password, meta) {
    const keys = [`email:${email.toLowerCase()}`, `ip:${meta.ip}`];
    if (await isRateLimited(keys)) {
      return { ok: false, error: "Muitas tentativas. Aguarde 15 minutos e tente novamente." };
    }
    const cred = await findCredentialsByEmail(email);
    // Verificação com custo constante mesmo quando o usuário não existe.
    const valid = cred?.hash
      ? await verifyPassword(password, cred.hash)
      : (await verifyPassword(password, "scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$AAAA"), false);
    if (!cred || !valid || cred.status !== "active" || (cred.isDemo && !demoModeEnabled())) {
      await recordAttempt(keys, false);
      return { ok: false, error: "E-mail ou senha inválidos." };
    }
    await recordAttempt(keys, true);
    const token = await createSession(cred.id, meta.userAgent);
    (await cookies()).set(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_HOURS * 3600,
    });
    return { ok: true, userId: cred.id };
  },

  async signOut() {
    const jar = await cookies();
    const token = jar.get(SESSION_COOKIE)?.value;
    if (token) await revokeSession(token);
    jar.delete(SESSION_COOKIE);
  },

  async revokeUser(userId) {
    await revokeAllSessions(userId);
  },

  async invite(user, createdBy) {
    const token = await createInviteToken(user.id, "invite", createdBy);
    return { link: `${appUrl()}/convite/${token}`, emailed: false };
  },

  async requestReset(user, createdBy) {
    const token = await createInviteToken(user.id, "reset", createdBy);
    await revokeAllSessions(user.id);
    return { link: `${appUrl()}/convite/${token}`, emailed: false };
  },

  async assuranceLevel() {
    return { current: "aal1", next: "aal1" };
  },
};
