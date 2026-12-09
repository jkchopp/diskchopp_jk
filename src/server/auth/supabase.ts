import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { AuthProvider } from "./provider";
import { findUserByAuthId, isRateLimited, recordAttempt } from "./users-repo";

/**
 * Supabase Auth. A chave secreta (service role) é usada SOMENTE aqui, no servidor,
 * para convites e revogação. Nunca é enviada ao navegador.
 */
function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} não configurada`);
  return v;
}

async function serverClient() {
  const jar = await cookies();
  return createServerClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), {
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
  return createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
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
    const supabase = await serverClient();
    await supabase.auth.resetPasswordForEmail(user.email, { redirectTo: `${appUrl()}/auth/callback?next=/definir-senha` });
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
