import "server-only";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { enviarTudo } from "@/server/ponte/enviar";
import { destinosAtivos } from "@/server/ponte/protocol";
import { requireActionCtx } from "@/server/auth/current";
import type { Ctx } from "@/server/context";
import { toActionError, type ActionResult } from "@/server/errors";

/**
 * Executa uma Server Action com sessão validada no servidor, erros seguros
 * e revalidação. Permissões são checadas dentro dos serviços de domínio.
 */
export async function run<T>(fn: (ctx: Ctx) => Promise<T>, opts: { revalidate?: string[]; message?: string } = {}): Promise<ActionResult<T>> {
  try {
    const ctx = await requireActionCtx();
    const data = await fn(ctx);
    for (const p of opts.revalidate ?? []) revalidatePath(p, "layout");
    // Ponte financeira: o que mudou vai para os outros sistemas logo depois da resposta.
    if (destinosAtivos().length) after(() => enviarTudo().catch(() => undefined));
    return { ok: true, data, message: opts.message };
  } catch (err) {
    // redirect()/notFound() do Next precisam propagar.
    if (err && typeof err === "object" && "digest" in err && String((err as { digest: unknown }).digest).startsWith("NEXT_")) throw err;
    return toActionError(err);
  }
}

/** Leitura de FormData com tipos. */
export function fd(form: FormData) {
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  return {
    str,
    opt: (k: string) => str(k) || null,
    int: (k: string) => {
      const s = str(k);
      if (s === "") return null;
      const n = Number(s);
      return Number.isFinite(n) ? Math.trunc(n) : NaN;
    },
    bool: (k: string) => form.get(k) === "on" || form.get(k) === "true",
    all: (k: string) => form.getAll(k).filter((v): v is string => typeof v === "string"),
    json: <T>(k: string): T | null => {
      const s = str(k);
      if (!s) return null;
      try {
        return JSON.parse(s) as T;
      } catch {
        return null;
      }
    },
  };
}
