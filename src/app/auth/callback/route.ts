import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { authProviderKind } from "@/server/auth/provider";

/**
 * Retorno dos links do Supabase Auth (convite/recuperação). Aceita os três formatos:
 *  - ?code=...                 (PKCE)
 *  - ?token_hash=...&type=...  (modelo de e-mail com {{ .TokenHash }})
 *  - #access_token=...         (fluxo implícito, padrão dos convites): o fragmento
 *    não chega ao servidor; redirecionamos para /auth-concluir e o navegador
 *    preserva o fragmento no redirecionamento.
 */
export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const next = url.searchParams.get("next") ?? "/";
  const dest = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  if (authProviderKind() !== "supabase") return NextResponse.redirect(new URL("/login", url.origin));

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  if (code || (tokenHash && type)) {
    const { exchangeCode, verifyEmailToken } = await import("@/server/auth/supabase");
    const ok = code ? await exchangeCode(code) : await verifyEmailToken(tokenHash!, type!);
    return NextResponse.redirect(new URL(ok ? dest : "/login?erro=link", url.origin));
  }
  const finish = new URL("/auth-concluir", url.origin);
  finish.searchParams.set("next", dest);
  return NextResponse.redirect(finish);
}
