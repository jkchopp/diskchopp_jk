import { NextResponse, type NextRequest } from "next/server";
import { authProviderKind } from "@/server/auth/provider";

/** Retorno dos links do Supabase Auth (convite/recuperação): troca o código por sessão. */
export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next") ?? "/";
  const dest = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  if (authProviderKind() !== "supabase" || !code) return NextResponse.redirect(new URL("/login", url.origin));
  const { exchangeCode } = await import("@/server/auth/supabase");
  const ok = await exchangeCode(code);
  return NextResponse.redirect(new URL(ok ? dest : "/login", url.origin));
}
