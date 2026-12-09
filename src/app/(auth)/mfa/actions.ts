"use server";

import { redirect } from "next/navigation";
import { authProviderKind } from "@/server/auth/provider";
import type { ActionResult } from "@/server/errors";

export async function verifyMfaAction(_: ActionResult<unknown> | null, form: FormData): Promise<ActionResult<unknown>> {
  if (authProviderKind() !== "supabase") redirect("/");
  const factorId = String(form.get("factorId") ?? "");
  const code = String(form.get("code") ?? "").replace(/\D/g, "");
  if (code.length !== 6) return { ok: false, error: "Informe os 6 dígitos do aplicativo autenticador.", fieldErrors: { code: "6 dígitos" } };
  const { mfaVerify } = await import("@/server/auth/supabase");
  if (!(await mfaVerify(factorId, code))) return { ok: false, error: "Código inválido ou expirado." };
  redirect("/");
}
