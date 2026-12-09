import "server-only";

/**
 * Interface de autenticação. A aplicação depende apenas desta interface;
 * `local` (e-mail/senha com sessões no PostgreSQL) e `supabase` (Supabase Auth)
 * são implementações intercambiáveis por AUTH_PROVIDER.
 */
export interface AuthProvider {
  readonly kind: "local" | "supabase";
  /** Retorna o id interno (app.users.id) da sessão atual, ou null. */
  currentUserId(): Promise<string | null>;
  signIn(email: string, password: string, meta: { ip: string; userAgent: string | null }): Promise<SignInResult>;
  signOut(): Promise<void>;
  /** Encerra todas as sessões do usuário (desativação/revogação). */
  revokeUser(userId: string, authUserId: string | null): Promise<void>;
  /** Convida um usuário; retorna link (modo local) ou envia e-mail (Supabase). */
  invite(user: { id: string; email: string; name: string }, createdBy: string): Promise<{ link?: string; emailed: boolean }>;
  /** Inicia recuperação de acesso. */
  requestReset(user: { id: string; email: string }, createdBy: string | null): Promise<{ link?: string; emailed: boolean }>;
  /** Nível de garantia da sessão (MFA). Local: sempre "aal1". */
  assuranceLevel(): Promise<{ current: "aal1" | "aal2"; next: "aal1" | "aal2" }>;
}

export type SignInResult =
  | { ok: true; userId: string; needsMfa?: boolean }
  | { ok: false; error: string };

export function authProviderKind(): "local" | "supabase" {
  return process.env.AUTH_PROVIDER === "supabase" ? "supabase" : "local";
}

/** Perfis de demonstração só existem no modo local fora de produção. */
export function demoModeEnabled(): boolean {
  return (
    authProviderKind() === "local" &&
    process.env.DEMO_MODE === "true" &&
    process.env.VERCEL_ENV !== "production"
  );
}

export async function getAuthProvider(): Promise<AuthProvider> {
  if (authProviderKind() === "supabase") {
    const { supabaseAuthProvider } = await import("./supabase");
    return supabaseAuthProvider;
  }
  const { localAuthProvider } = await import("./local");
  return localAuthProvider;
}
