import { NextResponse } from "next/server";
import { requireActionCtx } from "@/server/auth/current";
import { audit } from "@/server/audit";
import { withUser } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { runReport } from "@/server/reports/registry";
import { toCsv, toPdf } from "@/server/reports/render";
import { loadSettings } from "@/server/services/common";

/** Exportação protegida: sessão, permissão de exportação e colunas restritas por perfil; auditada. */
export async function GET(req: Request, { params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  if (!/^[a-z]{2,30}$/.test(report)) return NextResponse.json({ error: "Relatório inválido" }, { status: 400 });
  const url = new URL(req.url);
  const format = url.searchParams.get("format") === "pdf" ? "pdf" : "csv";
  const p: Record<string, string> = {};
  for (const [k, v] of url.searchParams) if (k !== "format") p[k] = v.slice(0, 100);
  try {
    const ctx = await requireActionCtx();
    const data = await runReport(ctx, report, p, "export");
    const company = await withUser(ctx.user.id, async (tx) => {
      await audit(tx, ctx, { action: "report.export", entity: "reports", entityId: null, data: { report, format, rows: data.rows.length, columns: data.columns.map((c) => c.key) } });
      return (await loadSettings(tx)).tradeName;
    });
    const stamp = new Date().toISOString().slice(0, 10);
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (format === "csv") {
      return new NextResponse(toCsv(data), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${report}-${stamp}.csv"` } });
    }
    const pdf = await toPdf(data, company, ctx.user.name);
    return new NextResponse(new Uint8Array(pdf), { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${report}-${stamp}.pdf"` } });
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[diskchopp] falha na exportação");
    return NextResponse.json({ error: "Não foi possível exportar." }, { status: 500 });
  }
}
