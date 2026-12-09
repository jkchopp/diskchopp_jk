import "server-only";
import PDFDocument from "pdfkit";
import { formatDateBR, formatDateTimeBR } from "@/domain/dates";
import { formatBRL } from "@/domain/money";
import type { Column, ReportData } from "./registry";

export function formatCell(c: Column, v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  switch (c.kind) {
    case "money":
      return formatBRL(Number(v));
    case "int":
      return String(v);
    case "date":
      return formatDateBR(String(v));
    case "datetime":
      return formatDateTimeBR(String(v));
    default:
      return String(v);
  }
}

/** Neutraliza injeção de fórmula em planilhas (=, +, -, @, tab, CR). */
function safe(s: string) {
  const t = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** CSV pt-BR (separador ;) com BOM para abrir corretamente no Excel. */
export function toCsv(d: ReportData): string {
  const lines = [d.columns.map((c) => safe(c.label)).join(";")];
  for (const r of d.rows) {
    lines.push(
      d.columns
        .map((c) => {
          const v = r[c.key];
          if (v === null || v === undefined) return "";
          if (c.kind === "money") return safe((Number(v) / 100).toFixed(2).replace(".", ","));
          if (c.kind === "date") return safe(formatDateBR(String(v)));
          if (c.kind === "datetime") return safe(formatDateTimeBR(String(v)));
          return safe(String(v));
        })
        .join(";"),
    );
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export function toPdf(d: ReportData, company: string, generatedBy: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const landscape = d.columns.length > 6;
    const doc = new PDFDocument({ size: "A4", layout: landscape ? "landscape" : "portrait", margin: 36, info: { Title: d.title, Producer: "DISK CHOPP" } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const width = doc.page.width - 72;
    doc.fontSize(14).font("Helvetica-Bold").text(`${company} — ${d.title}`);
    doc.fontSize(8).font("Helvetica").fillColor("#555").text(d.basis).text(`Gerado em ${formatDateTimeBR(new Date())} por ${generatedBy}`).fillColor("#000").moveDown(0.5);
    const colW = width / d.columns.length;
    const row = (cells: string[], bold = false) => {
      const h = Math.max(...cells.map((c) => doc.heightOfString(c, { width: colW - 4 }))) + 4;
      if (doc.y + h > doc.page.height - 48) doc.addPage();
      const y = doc.y;
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8);
      cells.forEach((c, i) => {
        const num = d.columns[i].kind === "money" || d.columns[i].kind === "int";
        doc.text(c, 36 + i * colW + 2, y + 2, { width: colW - 4, align: num ? "right" : "left" });
      });
      doc.y = y + h;
      doc.moveTo(36, doc.y).lineTo(36 + width, doc.y).strokeColor("#ddd").stroke();
    };
    row(d.columns.map((c) => c.label), true);
    for (const r of d.rows) row(d.columns.map((c) => formatCell(c, r[c.key])));
    if (d.totals && Object.keys(d.totals).length) row(d.columns.map((c, i) => (i === 0 ? "Totais" : d.totals![c.key] !== undefined ? formatCell(c, d.totals![c.key]) : "")), true);
    doc.end();
  });
}
