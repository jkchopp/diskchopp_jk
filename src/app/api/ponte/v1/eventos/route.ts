import { after, NextResponse } from "next/server";
import { enviarTudo } from "@/server/ponte/enviar";
import { verificar } from "@/server/ponte/protocol";
import { receberLote } from "@/server/ponte/receber";

/** Ponte financeira: recebe eventos dos outros sistemas (servidor → servidor, assinatura HMAC). */
export async function POST(req: Request) {
  const corpo = await req.text();
  if (corpo.length > 1_000_000) return NextResponse.json({ erro: "Lote grande demais." }, { status: 413 });
  const v = verificar({ origem: req.headers.get("x-ponte-origem"), timestamp: req.headers.get("x-ponte-timestamp"), assinatura: req.headers.get("x-ponte-assinatura") }, corpo);
  if (!v.ok) return NextResponse.json({ erro: v.erro }, { status: v.status });
  let json: unknown;
  try {
    json = JSON.parse(corpo);
  } catch {
    return NextResponse.json({ erro: "JSON inválido." }, { status: 400 });
  }
  try {
    const resultados = await receberLote(v.origem, json);
    // Pagamentos aplicados aqui mudam o título: devolve o título atualizado logo em seguida.
    after(() => enviarTudo().catch(() => undefined));
    return NextResponse.json({ resultados }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof Error && e.name === "ZodError") return NextResponse.json({ erro: "Formato inválido." }, { status: 400 });
    return NextResponse.json({ erro: "Falha temporária. Tente de novo." }, { status: 503 });
  }
}
