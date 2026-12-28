import { NextResponse } from "next/server";
import { titulosAlterados } from "@/server/ponte/enviar";
import { verificar } from "@/server/ponte/protocol";

/** Ponte financeira: títulos do DISK CHOPP alterados desde uma data (conferência). Assinatura sobre o caminho+query. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const caminho = u.pathname + u.search;
  const v = verificar({ origem: req.headers.get("x-ponte-origem"), timestamp: req.headers.get("x-ponte-timestamp"), assinatura: req.headers.get("x-ponte-assinatura") }, caminho);
  if (!v.ok) return NextResponse.json({ erro: v.erro }, { status: v.status });
  const cursor = u.searchParams.get("cursor");
  if (cursor && !/^[0-9a-f-]{36}$/i.test(cursor)) return NextResponse.json({ erro: "Cursor inválido." }, { status: 400 });
  try {
    const r = await titulosAlterados(u.searchParams.get("desde"), cursor);
    return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ erro: "Falha temporária. Tente de novo." }, { status: 503 });
  }
}
