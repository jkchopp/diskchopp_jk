import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { supabasePublishableKey, supabaseSecretKey } from "@/lib/db-env";
import type { AuthProvider } from "./provider";
import { findUserByAuthId, isRateLimited, recordAttempt } from "./users-repo";

/**
 * Supabase Auth. A chave secreta (service role) é usada SOMENTE aqui, no servidor,
 * para convites e revogação. Nunca é enviada ao navegador.
 */
function required(v: string | undefined, name: string): string {
  if (!v) throw new Error(`${name} não configurada`);
  return v;
}

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} não configurada`);
  return v;
}

async function serverClient() {
  const jar = await cookies();
  return createServerClient(env("NEXT_PUBLIC_SUPABASE_URL"), required(supabasePublishableKey(), "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => jar.set(name, value, options));
        } catch {
          // Server Components não podem gravar cookies; o proxy renova a sessão.
        }
      },
    },
  });
}

function adminClient() {
  return createClient(env("NEXT_PUBLIC_SUPABASE_URL"), required(supabaseSecretKey(), "SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function appUrl() {
  return process.env.APP_URL ?? "http://localhost:3000";
}

export const supabaseAuthProvider: AuthProvider = {
  kind: "supabase",

  async currentUserId() {
    const supabase = await serverClient();
    const { data } = await supabase.auth.getUser();
    if (!data.user) return null;
    return findUserByAuthId(data.user.id, data.user.email);
  },

  async signIn(email, password, meta) {
    const keys = [`email:${email.toLowerCase()}`, `ip:${meta.ip}`];
    if (await isRateLimited(keys)) return { ok: false, error: "Muitas tentativas. Aguarde 15 minutos." };
    const supabase = await serverClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      await recordAttempt(keys, false);
      return { ok: false, error: "E-mail ou senha inválidos." };
    }
    const userId = await findUserByAuthId(data.user.id, data.user.email);
    if (!userId) {
      await supabase.auth.signOut();
      await recordAttempt(keys, false);
      return { ok: false, error: "Acesso não autorizado. Solicite um convite à administração." };
    }
    await recordAttempt(keys, true);
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    return { ok: true, userId, needsMfa: aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2" };
  },

  async signOut() {
    const supabase = await serverClient();
    await supabase.auth.signOut();
  },

  async revokeUser(_userId, authUserId) {
    if (!authUserId) return;
    const admin = adminClient();
    // Bloqueia novos logins e invalida tokens de atualização.
    await admin.auth.admin.updateUserById(authUserId, { ban_duration: "876000h" });
    await admin.auth.admin.signOut(authUserId).catch(() => undefined);
  },

  async invite(user) {
    const admin = adminClient();
    const { error } = await admin.auth.admin.inviteUserByEmail(user.email, {
      redirectTo: `${appUrl()}/auth/callback?next=/definir-senha`,
      data: { name: user.name },
    });
    if (error) throw new Error("Falha ao enviar convite pelo Supabase Auth");
    return { emailed: true };
  },

  async requestReset(user) {
    // Fluxo implícito: o link funciona em qualquer navegador/dispositivo (o PKCE
    // exigiria abrir no mesmo navegador de quem pediu o reenvio).
    const supabase = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), required(supabasePublishableKey(), "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), {
      auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false },
    });
    const { error } = await supabase.auth.resetPasswordForEmail(user.email, { redirectTo: `${appUrl()}/auth/callback?next=/definir-senha` });
    if (error) throw new Error("Falha ao enviar o link pelo Supabase Auth");
    return { emailed: true };
  },

  async assuranceLevel() {
    const supabase = await serverClient();
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    return {
      current: (data?.currentLevel as "aal1" | "aal2") ?? "aal1",
      next: (data?.nextLevel as "aal1" | "aal2") ?? "aal1",
    };
  },
};

// ─────────── Fluxos auxiliares (somente AUTH_PROVIDER=supabase) ───────────

/** Troca o código do link de convite/recuperação por sessão (rota /auth/callback). */
export async function exchangeCode(code: string) {
  const supabase = await serverClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  return !error;
}

/** Valida link no formato token_hash (modelo de e-mail com {{ .TokenHash }}). */
export async function verifyEmailToken(tokenHash: string, type: import("@supabase/supabase-js").EmailOtpType) {
  const supabase = await serverClient();
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
  return !error;
}

/** Define a senha do usuário autenticado pelo link de convite/recuperação. */
export async function setOwnPassword(password: string) {
  const supabase = await serverClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw new Error("Não foi possível definir a senha.");
}

/** Situação do MFA (TOTP) da sessão atual. */
export async function mfaStatus() {
  const supabase = await serverClient();
  const { data } = await supabase.auth.mfa.listFactors();
  const verified = (data?.totp ?? []).filter((f) => f.status === "verified");
  return { hasFactor: verified.length > 0, factorId: verified[0]?.id ?? null };
}

/** Inicia o cadastro de TOTP; retorna QR (SVG data URL) e segredo para digitação manual. */
export async function mfaEnroll() {
  const supabase = await serverClient();
  // Remove fatores não verificados de tentativas anteriores.
  const { data: list } = await supabase.auth.mfa.listFactors();
  for (const f of list?.all ?? []) if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "DISK CHOPP" });
  if (error || !data) throw new Error("Não foi possível iniciar a verificação em duas etapas.");
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

/** Verifica o código TOTP e eleva a sessão para aal2. */
export async function mfaVerify(factorId: string, code: string) {
  const supabase = await serverClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  return !error;
}

/**
 * Recuperação de MFA (perda do aparelho): executada pela administração após
 * conferência de identidade. Remove os fatores e encerra as sessões do usuário;
 * no próximo acesso ele cadastra um novo autenticador.
 */
export async function adminResetMfa(authUserId: string) {
  const admin = adminClient();
  const { data } = await admin.auth.admin.mfa.listFactors({ userId: authUserId });
  for (const f of data?.factors ?? []) await admin.auth.admin.mfa.deleteFactor({ userId: authUserId, id: f.id });
  await admin.auth.admin.signOut(authUserId).catch(() => undefined);
}
