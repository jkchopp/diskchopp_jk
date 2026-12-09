import { NextResponse } from "next/server";
import { requireActionCtx } from "@/server/auth/current";
import { AppError } from "@/server/errors";
import { parsePdfOptions, renderOrderPdf } from "@/server/pdf/order-pdf";

/** PDF protegido: exige sessão e autorização de leitura do pedido (RLS). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Pedido inválido" }, { status: 400 });
  try {
    const ctx = await requireActionCtx();
    const pdf = await renderOrderPdf(ctx, id, parsePdfOptions(new URL(req.url).searchParams));
    return new NextResponse(new Uint8Array(pdf.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${pdf.filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[diskchopp] falha ao gerar PDF");
    return NextResponse.json({ error: "Não foi possível gerar o PDF." }, { status: 500 });
  }
}
