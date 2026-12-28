import { createServerClient } from "@supabase/ssr";
import { supabasePublishableKey } from "@/lib/db-env";
import { NextResponse, type NextRequest } from "next/server";

/**
 * CSP com nonce por requisição (scripts) e proteção de origem para métodos
 * que alteram estado em rotas /api (Server Actions já comparam Origin × Host).
 */
export async function proxy(request: NextRequest) {
  const method = request.method.toUpperCase();
  // A ponte financeira é chamada por outros servidores (sem Origin) e se autentica por assinatura HMAC.
  const ponte = request.nextUrl.pathname.startsWith("/api/ponte/");
  if (ponte) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    const origin = request.headers.get("origin");
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (!origin || !host || new URL(origin).host !== host) {
      return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
    }
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // Atributos style gerados pelo React exigem 'unsafe-inline' em estilos (scripts seguem estritos).
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    `connect-src 'self'${supabase ? ` ${supabase}` : ""}${isDev ? " ws:" : ""}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  // Caminho pedido: usado para voltar à mesma tela depois do login.
  requestHeaders.set("x-pathname", request.nextUrl.pathname + request.nextUrl.search);
  requestHeaders.set("Content-Security-Policy", csp);
  let response = NextResponse.next({ request: { headers: requestHeaders } });

  // Supabase: renova o token de sessão (Server Components não gravam cookies).
  if (process.env.AUTH_PROVIDER === "supabase" && supabase && supabasePublishableKey()) {
    const client = createServerClient(supabase, supabasePublishableKey()!, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          for (const c of list) request.cookies.set(c.name, c.value);
          requestHeaders.set("cookie", request.cookies.toString());
          response = NextResponse.next({ request: { headers: requestHeaders } });
          for (const c of list) response.cookies.set(c.name, c.value, c.options);
        },
      },
    });
    await client.auth.getUser().catch(() => null);
  }

  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico|logo.svg|icons/|offline.html|sw.js|manifest.webmanifest).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
