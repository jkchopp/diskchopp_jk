import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { rotinaDiaria } from "@/server/ponte/enviar";
import { ponteLigada } from "@/server/ponte/protocol";

export const maxDuration = 300;

/** Rotina diária da ponte (agendada na Vercel): reenvia pendências, confere com os outros sistemas e limpa. */
export async function GET(req: Request) {
  const segredo = process.env.CRON_SECRET ?? "";
  const veio = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const ok = segredo.length >= 16 && veio.length === segredo.length && timingSafeEqual(Buffer.from(veio), Buffer.from(segredo));
  if (!ok) return NextResponse.json({ erro: "Não autorizado." }, { status: 401 });
  if (!ponteLigada()) return NextResponse.json({ desligada: true });
  const r = await rotinaDiaria();
  return NextResponse.json({
    envio: r.envio.map((e) => ({ destino: e.destino, enviados: e.enviados, recusados: e.recusados, erro: e.erro ?? null })),
    conferencias: r.conferencias,
  });
}
