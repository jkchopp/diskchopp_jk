"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { hashPassword, validatePasswordStrength } from "@/server/auth/password";
import { getAuthProvider, authProviderKind } from "@/server/auth/provider";
import { consumeInviteToken } from "@/server/auth/users-repo";
import type { ActionResult } from "@/server/errors";

async function meta() {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "local";
  return { ip, userAgent: h.get("user-agent") };
}

function safeNext(next: string | null) {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/";
}

export async function loginAction(_: ActionResult<unknown> | null, form: FormData): Promise<ActionResult<unknown>> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { ok: false, error: "Informe e-mail e senha.", fieldErrors: { ...(email ? {} : { email: "Obrigatório" }), ...(password ? {} : { password: "Obrigatório" }) } };
  if (email.length > 200 || password.length > 200) return { ok: false, error: "E-mail ou senha inválidos." };
  const provider = await getAuthProvider();
  const res = await provider.signIn(email, password, await meta());
  if (!res.ok) return { ok: false, error: res.error };
  if (res.needsMfa) redirect("/mfa");
  redirect(safeNext(String(form.get("next") ?? "")));
}

/** Aceite de convite / recuperação no modo local (token de uso único, 72 h). */
export async function acceptInviteAction(_: ActionResult<unknown> | null, form: FormData): Promise<ActionResult<unknown>> {
  if (authProviderKind() !== "local") return { ok: false, error: "Use o link enviado por e-mail." };
  const token = String(form.get("token") ?? "");
  const password = String(form.get("password") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  const weak = validatePasswordStrength(password);
  if (weak) return { ok: false, error: weak, fieldErrors: { password: weak } };
  if (password !== confirm) return { ok: false, error: "As senhas não conferem.", fieldErrors: { confirm: "Repita a mesma senha" } };
  const userId = await consumeInviteToken(token, await hashPassword(password));
  if (!userId) return { ok: false, error: "Convite inválido, expirado ou já utilizado. Peça um novo à administração." };
  redirect("/login?ok=senha");
}
