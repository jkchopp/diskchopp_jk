"use server";

import { redirect } from "next/navigation";
import { validatePasswordStrength } from "@/server/auth/password";
import type { ActionResult } from "@/server/errors";

export async function setPasswordAction(_: ActionResult<unknown> | null, form: FormData): Promise<ActionResult<unknown>> {
  const password = String(form.get("password") ?? "");
  const weak = validatePasswordStrength(password);
  if (weak) return { ok: false, error: weak, fieldErrors: { password: weak } };
  if (password !== String(form.get("confirm") ?? "")) return { ok: false, error: "As senhas não conferem.", fieldErrors: { confirm: "Repita a mesma senha" } };
  const { setOwnPassword } = await import("@/server/auth/supabase");
  try {
    await setOwnPassword(password);
  } catch {
    return { ok: false, error: "Link expirado. Solicite um novo convite." };
  }
  redirect("/");
}
