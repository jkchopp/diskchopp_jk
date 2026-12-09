import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { Permission } from "@/domain/permissions";
import type { Ctx, SessionUser } from "../context";
import { AuthRequiredError, ForbiddenError } from "../errors";
import { getAuthProvider } from "./provider";
import { loadSessionUser } from "./users-repo";

/** Usuário da requisição atual (memoizado por requisição). Permissões lidas do banco a cada requisição. */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const provider = await getAuthProvider();
  const userId = await provider.currentUserId();
  if (!userId) return null;
  const user = await loadSessionUser(userId);
  if (!user) return null;
  if (provider.kind === "supabase" && user.privileged && process.env.REQUIRE_MFA_PRIVILEGED !== "false") {
    const aal = await provider.assuranceLevel();
    if (aal.current !== "aal2") return { ...user, permissions: [] as Permission[], roleKey: "mfa_pending" };
  }
  return user;
});

/** Para páginas: redireciona ao login sem sessão; 403 sem permissão. */
export async function requirePageCtx(perm?: Permission | Permission[]): Promise<Ctx> {
  const user = await getCurrentUser();
  if (!user) redirect(await loginUrl());
  if (user.roleKey === "mfa_pending") redirect("/mfa");
  if (perm) {
    const list = Array.isArray(perm) ? perm : [perm];
    if (!list.some((p) => user.permissions.includes(p))) redirect("/sem-permissao");
  }
  return { user };
}

/** Login que retorna à tela pedida (acesso direto, recarga ou sessão expirada). */
async function loginUrl() {
  const path = (await headers()).get("x-pathname") ?? "";
  const ok = path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") && !path.startsWith("/login");
  return ok && path !== "/" ? `/login?next=${encodeURIComponent(path)}` : "/login";
}

/** Para Server Actions e rotas de API: lança erro em vez de redirecionar. */
export async function requireActionCtx(): Promise<Ctx> {
  const user = await getCurrentUser();
  if (!user) throw new AuthRequiredError();
  if (user.roleKey === "mfa_pending") throw new ForbiddenError("Conclua a verificação em duas etapas.");
  return { user };
}
