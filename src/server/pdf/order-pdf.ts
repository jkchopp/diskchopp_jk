import "server-only";
import PDFDocument from "pdfkit";
import { asc, eq } from "drizzle-orm";
import { formatDateBR, formatDateTimeBR } from "@/domain/dates";
import { formatBRL, formatPerLiter } from "@/domain/money";
import { formatTaxId } from "@/domain/tax-id";
import { ORDER_STATUS_LABEL, type OrderStatus } from "@/domain/labels";
import { canAny, type Ctx } from "../context";
import { withUser } from "../db/client";
import { customers, orderEquipment, orderItems, orderServices, orders, products, technicalServices, equipment as equipmentT, type Address } from "../db/schema";
import { ForbiddenError, NotFoundError } from "../errors";
import { loadSettings } from "../services/common";
import { orderFinance } from "../services/ledger";
import type { OrderTotalsSummary } from "../services/orders";
import { audit } from "../audit";

const METHOD: Record<string, string> = { pix: "PIX", cash: "Dinheiro", debit: "Débito", credit: "Crédito", boleto: "Boleto", transfer: "Transferência" };

function addressLine(a: Address | null | undefined) {
  if (!a) return "";
  return [[a.street, a.number].filter(Boolean).join(", "), a.complement, a.district, [a.city, a.state].filter(Boolean).join("/"), a.zip].filter(Boolean).join(" — ");
}

/** Opções de impressão: cor ("laranja" econômico = só textos e títulos em laranja, sem áreas preenchidas; "pb" = preto e branco) e nº de vias. */
export type PdfColor = "laranja" | "pb";
export interface OrderPdfOptions {
  color?: PdfColor;
  copies?: 1 | 2;
}

export function parsePdfOptions(params: URLSearchParams): Required<OrderPdfOptions> {
  return { color: params.get("cor") === "pb" ? "pb" : "laranja", copies: params.get("vias") === "1" ? 1 : 2 };
}

export interface OrderPdf {
  bytes: Buffer;
  filename: string;
  /** Texto escrito no documento (para verificação automatizada). */
  text: string;
}

/**
 * PDF A4 do pedido para o cliente. Autorização: orders.export/orders.view, ou
 * logística atribuída ao pedido (escopo garantido por RLS; recebimentos ocultos). Nunca inclui
 * observações internas, custos, margem, valor patrimonial nem dados pessoais da equipe.
 */
export async function renderOrderPdf(ctx: Ctx, orderId: string, opts: OrderPdfOptions = {}): Promise<OrderPdf> {
  const color: PdfColor = opts.color ?? "laranja";
  const copies = opts.copies ?? 2;
  if (!canAny(ctx, ["orders.view", "orders.export", "orders.view_assigned"])) throw new ForbiddenError();
  // Leitura sob RLS: fora do escopo o pedido "não existe"; valores recebidos só para quem vê finanças.
  const showReceived = canAny(ctx, ["orders.view", "finance.view"]);
  const data = await withUser(ctx.user.id, async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
    if (!o) throw new NotFoundError("Pedido não encontrado ou fora do seu escopo");
    const [live] = await tx.select().from(customers).where(eq(customers.id, o.customerId));
    // Pedido confirmado: usa o retrato da confirmação (PDF histórico não muda).
    const cust = o.customerSnapshot ?? (live ? { name: live.name, legalName: live.legalName, document: live.document, phone: live.phone } : null);
    const items = await tx
      .select({ i: orderItems, brand: products.brand, name: products.name })
      .from(orderItems)
      .innerJoin(products, eq(products.id, orderItems.productId))
      .where(eq(orderItems.orderId, orderId))
      .orderBy(asc(orderItems.position));
    const svcs = await tx
      .select({ s: orderServices, name: technicalServices.name })
      .from(orderServices)
      .innerJoin(technicalServices, eq(technicalServices.id, orderServices.serviceId))
      .where(eq(orderServices.orderId, orderId));
    const eqs = await tx
      .select({ code: equipmentT.code, name: equipmentT.name, mode: orderEquipment.mode })
      .from(orderEquipment)
      .innerJoin(equipmentT, eq(equipmentT.id, orderEquipment.equipmentId))
      .where(eq(orderEquipment.orderId, orderId));
    const settings = await loadSettings(tx);
    const fin = o.status === "draft" || !showReceived ? null : await orderFinance(tx, orderId);
    await audit(tx, ctx, { action: "order.pdf", entity: "order", entityId: orderId, data: { version: o.version } });
    const extra = live
      ? { email: live.email, legalName: live.legalName, document: live.document, address: live.address, registeredAddress: live.registeredAddress, ie: live.registry?.stateRegistration ?? null, paymentTerms: live.paymentTerms }
      : null;
    return { o, cust, extra, items, svcs, eqs, settings, fin };
  });

  const { o, cust, extra, items, svcs, eqs, settings, fin } = data;
  const totals = (o.totals ?? {}) as Partial<OrderTotalsSummary>;
  const isDraft = o.status === "draft";
  const docTitle = isDraft ? "ORÇAMENTO" : "PEDIDO";
  const docNumber = `${isDraft ? "ORC" : "PED"}-${String(o.number).padStart(6, "0")}`;
  const doc = new PDFDocument({ size: "A4", margin: 36, bufferPages: true, info: { Title: `${docTitle === "ORÇAMENTO" ? "Orçamento" : "Pedido"} ${docNumber} — ${settings.tradeName}`, Author: settings.tradeName, Creator: "DISK CHOPP" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve) => doc.on("end", () => resolve()));
  const written: string[] = [];

  // Modelo da JK CHOPP: títulos em laranja, quadros com borda fina, venda em verde, consignação em azul.
  // "Preto e branco": mesma estrutura, só preto e cinzas.
  const pb = color === "pb";
  const M = 36;
  const PH = doc.page.height;
  const W = doc.page.width - 2 * M;
  const BOTTOM = PH - M - 24;
  const C = pb
    ? { accent: "#000000", ink: "#111111", muted: "#666666", faint: "#999999", line: "#C8C8C8", head: "#F0F0F0", sale: "#000000", cons: "#333333", bonus: "#333333", good: "#111111", bad: "#000000", noteBg: "#F4F4F4", noteLine: "#BBBBBB" }
    : { accent: "#C25A0A", ink: "#1A1A1A", muted: "#666666", faint: "#9A9A9A", line: "#D6D6D6", head: "#F2F2F2", sale: "#1E7B34", cons: "#1F4FB5", bonus: "#7A3FB0", good: "#2E8B3E", bad: "#C62828", noteBg: "#FFF9E6", noteLine: "#F0C850" };
  const F = "Helvetica";
  const FB = "Helvetica-Bold";
  type Align = "left" | "right" | "center";
  type TxtOpts = { width?: number; align?: Align; font?: string; size?: number; color?: string; underline?: boolean };

  const txt = (s: string, x: number, y0: number, o: TxtOpts = {}) => {
    written.push(s);
    doc.font(o.font ?? F).fontSize(o.size ?? 8.5).fillColor(o.color ?? C.ink);
    doc.text(s, x, y0, { width: o.width, align: o.align ?? "left", lineGap: 1, underline: o.underline });
    return doc.y;
  };
  const hOf = (s: string, width: number, size = 8.5, font = F) => {
    doc.font(font).fontSize(size);
    return doc.heightOfString(s, { width, lineGap: 1 });
  };
  const hline = (y0: number, x0: number, x1: number, c = C.line, w = 0.6) => doc.moveTo(x0, y0).lineTo(x1, y0).lineWidth(w).strokeColor(c).stroke();
  const vline = (x0: number, y0: number, y1: number, c = C.line) => doc.moveTo(x0, y0).lineTo(x0, y1).lineWidth(0.6).strokeColor(c).stroke();
  const box = (x: number, y0: number, w: number, h: number, stroke = C.line, fill?: string) => {
    if (fill) doc.rect(x, y0, w, h).fill(fill);
    doc.rect(x, y0, w, h).lineWidth(0.7).strokeColor(stroke).stroke();
  };
  let y = M;
  const ensure = (h: number, onNewPage?: () => void) => {
    if (y + h <= BOTTOM) return false;
    doc.addPage();
    y = M;
    onNewPage?.();
    return true;
  };

  const logo = (() => {
    if (!settings.logoData?.startsWith("data:image/")) return null;
    try {
      return Buffer.from(settings.logoData.split(",")[1] ?? "", "base64");
    } catch {
      return null;
    }
  })();

  // Situação do pagamento (selo ao lado do status), somente para quem pode ver valores recebidos.
  const payChip = (() => {
    if (!showReceived) return null;
    const due = fin?.dueCents ?? totals.dueTotalCents ?? 0;
    const paid = fin?.paidCents ?? 0;
    if (due > 0 && paid >= due) return { label: "Pago", fg: pb ? "#111111" : "#1E6B30", bg: pb ? "#EDEDED" : "#E3F4E6" };
    if (paid > 0) return { label: "Pago parcial", fg: pb ? "#111111" : "#8A5A00", bg: pb ? "#EDEDED" : "#FFF1D6" };
    return { label: "Não pago", fg: pb ? "#111111" : "#B3261E", bg: pb ? "#EDEDED" : "#FDE4E4" };
  })();
  const statusChip = { label: ORDER_STATUS_LABEL[o.status as OrderStatus] ?? o.status, fg: o.status === "cancelled" ? (pb ? "#000000" : "#B3261E") : "#333333", bg: "#F1F1F1" };

  const chip = (label: string, xRight: number, y0: number, fg: string, bg: string) => {
    doc.font(F).fontSize(7.5);
    const w = doc.widthOfString(label) + 12;
    const x = xRight - w;
    doc.roundedRect(x, y0, w, 14, 2).fill(bg);
    doc.roundedRect(x, y0, w, 14, 2).lineWidth(0.5).strokeColor(C.line).stroke();
    txt(label, x, y0 + 3.5, { width: w, align: "center", size: 7.5, color: fg });
    return x;
  };

  // ── Cabeçalho
  const drawHeader = (via: string | null) => {
    y = M;
    if (via) txt(via.toUpperCase(), M, y - 14, { width: W, align: "right", font: FB, size: 6.5, color: C.faint });
    let x = M;
    let drew = false;
    if (logo) {
      try {
        doc.image(logo, M, y, { fit: [56, 56] });
        drew = true;
      } catch {
        drew = false;
      }
    }
    if (!drew) {
      doc.rect(M, y, 56, 56).fill(pb ? "#000000" : "#1A1A1A");
      txt("JK", M, y + 18, { width: 56, align: "center", font: FB, size: 17, color: pb ? "#FFFFFF" : "#E2B33C" });
    }
    x = M + 64;
    const leftW = W * 0.55;
    let ly = txt(settings.tradeName, x, y + 1, { font: FB, size: 15, width: leftW });
    const lines = [
      settings.phone ? `Telefone: ${settings.phone}` : "",
      settings.email ? `Email: ${settings.email}` : "",
      settings.document ? `CNPJ: ${formatTaxId(settings.document)}` : "",
      [settings.address, [settings.city, settings.state].filter(Boolean).join("/")].filter(Boolean).join(" — "),
    ].filter(Boolean);
    for (const l of lines) ly = txt(l, x, ly + 1, { size: 7.5, color: C.muted, width: leftW });

    const rx = M + W * 0.55;
    const rw = W * 0.45;
    txt(docTitle, rx, y, { width: rw, align: "right", font: FB, size: 18, color: C.accent });
    txt(docNumber, rx, y + 21, { width: rw, align: "right", font: FB, size: 10 });
    let cx = M + W;
    if (payChip) cx = chip(payChip.label, cx, y + 36, payChip.fg, payChip.bg) - 4;
    chip(statusChip.label, cx, y + 36, statusChip.fg, statusChip.bg);
    txt(`Emissão: ${formatDateBR(o.orderDate)}`, rx, y + 55, { width: rw, align: "right", size: 7.5, color: C.muted });
    y = Math.max(ly, y + 66) + 8;
  };

  // ── Quadro com título laranja e linhas "Rótulo: valor"
  type Row = [string, string];
  const rowsHeight = (rows: Row[], w: number) => rows.reduce((a, [k, v]) => a + hOf(`${k}: ${v}`, w - 16) + 2, 0);
  const drawCard = (title: string, rows: Row[], x: number, w: number, h: number, empty: string) => {
    box(x, y, w, h);
    txt(title.toUpperCase(), x + 8, y + 9, { font: FB, size: 8.5, color: C.accent });
    let ry = y + 24;
    if (!rows.length) {
      txt(empty, x + 8, ry, { size: 7.5, color: C.faint, width: w - 16 });
      return;
    }
    for (const [k, v] of rows) {
      written.push(`${k}: ${v}`);
      doc.font(FB).fontSize(7.5).fillColor(C.ink).text(`${k}: `, x + 8, ry, { width: w - 16, continued: true, lineGap: 1 });
      doc.font(F).text(v, { lineGap: 1 });
      ry = doc.y + 2;
    }
  };
  const nonEmpty = (rows: [string, string | null | undefined][]) => rows.filter(([, v]) => v && String(v).trim()) as Row[];

  const docDigits = (cust?.document ?? "").replace(/\D/g, "");
  const clientRows = nonEmpty([
    ["Nome", cust?.name],
    [docDigits.length > 11 ? "CNPJ" : "CPF", cust?.document ? formatTaxId(cust.document) : null],
    ["Telefone", cust?.phone],
    ["Email", extra?.email],
  ]);
  const hhmm = (t?: string | null) => (t ? t.slice(0, 5) : "");
  const eventRows = nonEmpty([
    ["Data", o.eventDate ? formatDateBR(o.eventDate) : null],
    ["Horário", o.eventStart ? `${hhmm(o.eventStart)}${o.eventEnd ? ` às ${hhmm(o.eventEnd)}` : ""}` : null],
    ["Local", o.eventLocation],
    ["Endereço", addressLine(o.deliveryAddress as Address)],
    ["Entrega", o.deliveryDate ? `${formatDateBR(o.deliveryDate)}${o.deliveryWindowStart ? ` · ${hhmm(o.deliveryWindowStart)}–${hhmm(o.deliveryWindowEnd) || "—"}` : ""}` : null],
    ["Recolhimento", o.pickupDate ? `${formatDateBR(o.pickupDate)}${o.pickupTime ? ` · ${hhmm(o.pickupTime)}` : ""}` : null],
    ["Contato no local", [o.onsiteContactName, o.onsiteContactPhone].filter(Boolean).join(" · ")],
  ]);
  const fiscalDoc = extra?.document || cust?.document || "";
  const fiscalRows = nonEmpty([
    ["Razão social", extra?.legalName || cust?.legalName],
    [fiscalDoc.replace(/\D/g, "").length > 11 ? "CNPJ" : "CPF", fiscalDoc ? formatTaxId(fiscalDoc) : null],
    ["Inscrição estadual", extra?.ie],
    ["Endereço", addressLine((extra?.registeredAddress && Object.keys(extra.registeredAddress).length ? extra.registeredAddress : extra?.address) as Address)],
    ["Email", extra?.email],
  ]);

  // ── Tabela de itens (Descrição / Composição | Qtd. | V. Unit. | V. Emb. | Total)
  type Line = { title: string; sub: string[]; note?: string; noteColor?: string; qty: string; unit: string; emb: string; total: string };
  const IX = M + 6;
  const IW = W - 12;
  const cols = [IW - 45 - 64 - 52 - 66, 45, 64, 52, 66];
  const heads = ["Descrição / Composição", "Qtd.", "V. Unit.", "V. Emb.", "Total"];
  const lineHeight = (l: Line) => {
    const w = cols[0] - 8;
    let h = hOf(l.title, w, 8, FB) + 1;
    for (const s0 of l.sub) h += hOf(s0, w, 7) + 0.5;
    if (l.note) h += hOf(l.note, w, 7) + 0.5;
    return Math.max(h + 9, 26);
  };
  const tableHead = () => {
    doc.rect(IX, y, IW, 15).fill(C.head);
    let cx = IX;
    heads.forEach((hd, i) => {
      txt(hd, cx + 4, y + 4.5, { width: cols[i] - 8, align: i === 0 ? "left" : i === 1 ? "center" : "right", font: FB, size: 7 });
      cx += cols[i];
    });
    doc.rect(IX, y, IW, 15).lineWidth(0.6).strokeColor(C.line).stroke();
    y += 15;
  };
  const group = (title: string, tone: string, lines: Line[]) => {
    if (!lines.length) return;
    ensure(15 + 15 + lineHeight(lines[0]) + 4);
    doc.rect(IX, y + 3, 5, 5).fill(tone);
    txt(title.toUpperCase(), IX + 8, y + 1.5, { font: FB, size: 8, color: tone });
    y += 13;
    tableHead();
    for (const l of lines) {
      const rh = lineHeight(l);
      ensure(rh, tableHead);
      const top = y;
      let ty = top + 4.5;
      ty = txt(l.title, IX + 4, ty, { font: FB, size: 8, width: cols[0] - 8 }) + 1;
      for (const s0 of l.sub) ty = txt(s0, IX + 4, ty, { size: 7, color: C.muted, width: cols[0] - 8 }) + 0.5;
      if (l.note) txt(l.note, IX + 4, ty, { size: 7, color: l.noteColor ?? C.cons, width: cols[0] - 8, underline: !pb });
      const mid = top + rh / 2 - 4;
      let cx = IX + cols[0];
      [l.qty, l.unit, l.emb, l.total].forEach((v, k) => {
        const i = k + 1;
        txt(v, cx + 4, mid, { width: cols[i] - 8, align: i === 1 ? "center" : "right", font: i === 4 ? FB : F, size: 8 });
        cx += cols[i];
      });
      // grade
      doc.rect(IX, top, IW, rh).lineWidth(0.6).strokeColor(C.line).stroke();
      let vx = IX;
      for (let i = 0; i < cols.length - 1; i++) {
        vx += cols[i];
        vline(vx, top, top + rh);
      }
      y += rh;
    }
    y += 8;
  };

  const itemLine = (x: (typeof items)[number], note?: string, noteColor?: string): Line => {
    const { i, brand, name } = x;
    const bonus = i.modality === "bonus";
    const unit = bonus ? 0 : i.barrelCents;
    return {
      title: `${name} ${i.liters}L`,
      sub: [`${i.quantity} un. · ${brand}`, bonus ? `${i.quantity} × R$ 0,00 (bonificação)` : `${i.quantity} × ${formatBRL(unit)} · ${i.liters} L a ${formatPerLiter(i.pricePerLiterE4)}`],
      note,
      noteColor,
      qty: String(i.quantity),
      unit: formatBRL(unit),
      emb: "-",
      total: bonus ? "R$ 0,00" : i.modality === "consignment" ? formatBRL(i.barrelCents * i.quantity) : formatBRL(i.lineCents),
    };
  };
  const saleLines = items.filter((x) => x.i.modality === "sale").map((x) => itemLine(x));
  const consLines = items.filter((x) => x.i.modality === "consignment").map((x) => itemLine(x, "Consignação — valor estimado. Definitivo conforme consumo apurado no fechamento.", C.cons));
  const bonusLines = items.filter((x) => x.i.modality === "bonus").map((x) => itemLine(x, "Bonificação — sem cobrança.", C.bonus));
  const svcLines: Line[] = svcs.map(({ s, name }) => ({
    title: name,
    sub: [s.description || "", `${s.quantity} × ${s.charged ? formatBRL(s.unitCents) : "R$ 0,00"}`].filter(Boolean),
    note: s.charged ? undefined : "Serviço sem cobrança.",
    noteColor: C.muted,
    qty: String(s.quantity),
    unit: s.charged ? formatBRL(s.unitCents) : "R$ 0,00",
    emb: "-",
    total: s.charged ? formatBRL(s.unitCents * s.quantity) : "R$ 0,00",
  }));
  const eqLines: Line[] = eqs.map((e) => ({
    title: e.name,
    sub: [`Código ${e.code} · ${e.mode === "fixed" ? "Fixo no cliente (comodato)" : "Temporário — retorna no recolhimento"}`],
    qty: "1",
    unit: "-",
    emb: "-",
    total: "Comodato",
  }));

  const drawBody = () => {
    // Cliente | Evento
    const gap = 8;
    const cw = (W - gap) / 2;
    const h = Math.max(28 + rowsHeight(clientRows, cw), 28 + rowsHeight(eventRows, cw), 46);
    ensure(h);
    drawCard("Cliente", clientRows, M, cw, h, "Sem dados do cliente");
    drawCard("Evento", eventRows, M + cw + gap, cw, h, "Sem dados de evento");
    y += h + 10;

    // Itens (quadro externo quando couber na mesma página)
    ensure(80);
    const boxTop = y;
    const startPage = doc.bufferedPageRange().count;
    y += 8;
    txt("ITENS", IX, y, { font: FB, size: 9, color: C.accent });
    y += 16;
    group("Itens de venda", C.sale, saleLines);
    group("Itens em consignação", C.cons, consLines);
    group("Bonificação", C.bonus, bonusLines);
    group("Serviços técnicos", C.ink, svcLines);
    group("Equipamentos", C.muted, eqLines);
    if (!items.length && !svcs.length && !eqs.length) {
      txt("Nenhum item lançado.", IX, y, { size: 8, color: C.faint });
      y += 16;
    }
    if (doc.bufferedPageRange().count === startPage) box(M, boxTop, W, y - boxTop);
    y += 10;

    // Totais (esquerda) | Pagamento (direita, quadro amarelo)
    const tl: [string, number, "cons" | null][] = [];
    tl.push(["Subtotal venda:", totals.salesSubtotalCents ?? 0, null]);
    if (totals.servicesTotalCents) tl.push(["Serviços:", totals.servicesTotalCents, null]);
    if (totals.deliveryFeeCents) tl.push(["Taxa de entrega:", totals.deliveryFeeCents, null]);
    if (totals.additionsTotalCents) tl.push(["Acréscimos:", totals.additionsTotalCents, null]);
    if (totals.discountCents) tl.push(["Desconto:", -totals.discountCents, null]);
    const consigned = totals.consignedPotentialCents ?? 0;
    if (consigned) tl.push(["Consignação (estimado):", consigned, "cons"]);
    const due = totals.dueTotalCents ?? 0;
    const grand = due + consigned;

    const half = (W - gap) / 2;
    const rowH = 15;
    const leftH = 10 + tl.length * rowH + 8 + 26 + 8;
    const pay: [string, string, string | null, boolean][] = [];
    pay.push(["Total do pedido", formatBRL(due), null, false]);
    if (consigned) pay.push(["Consignação (cobrada conforme consumo)", `até ${formatBRL(consigned)}`, null, false]);
    if (fin) {
      if (fin.dueCents !== due) pay.push(["Cobrado até agora", formatBRL(fin.dueCents), null, false]);
      pay.push(["Valor recebido", formatBRL(fin.paidCents), C.good, false]);
      pay.push(["Saldo a pagar", formatBRL(Math.max(0, fin.openCents)), C.bad, true]);
    } else if (showReceived && !isDraft) {
      pay.push(["Saldo a pagar", formatBRL(due), C.bad, true]);
    }
    const rightH = 26 + pay.length * rowH + 8;
    const bh = Math.max(leftH, rightH);
    ensure(bh);
    const top = y;
    box(M, top, half, bh);
    let ty = top + 10;
    for (const [k, v, kind] of tl) {
      const c = kind === "cons" ? C.cons : C.ink;
      txt(k, M + 8, ty, { width: half * 0.62 - 8, align: "right", size: 7.5, color: c, underline: kind === "cons" && !pb });
      txt(formatBRL(v), M + half * 0.62, ty, { width: half * 0.38 - 10, align: "right", size: 7.5, color: c, underline: kind === "cons" && !pb });
      hline(ty + 11, M + 8, M + half - 8, C.line, 0.5);
      ty += rowH;
    }
    hline(ty + 1, M + 8, M + half - 8, C.ink, 1.4);
    doc.rect(M + 8, ty + 4, half - 16, 24).fill(C.head);
    txt(consigned ? "TOTAL ESTIMADO:" : "TOTAL:", M + 8, ty + 11, { width: half * 0.62 - 8, align: "right", font: FB, size: 10.5 });
    txt(formatBRL(grand), M + half * 0.62, ty + 11, { width: half * 0.38 - 10, align: "right", font: FB, size: 10.5 });

    const px = M + half + gap;
    box(px, top, half, bh, C.noteLine, C.noteBg);
    txt("PAGAMENTO", px + 8, top + 9, { font: FB, size: 8.5, color: C.accent });
    let py = top + 25;
    for (const [k, v, c, strong] of pay) {
      txt(k, px + 8, py, { size: 7.5, font: strong ? FB : F, width: half * 0.6 });
      txt(v, px + half * 0.55, py, { size: 7.5, font: strong ? FB : F, color: c ?? C.ink, width: half * 0.45 - 8, align: "right" });
      hline(py + 11, px + 8, px + half - 8, C.noteLine, 0.4);
      py += rowH;
    }
    y = top + bh + 10;

    // Dados para nota fiscal
    const fw = W;
    const fh = 26 + (fiscalRows.length ? rowsHeight(fiscalRows, fw) : 10) + 4;
    ensure(fh);
    drawCard("Dados para nota fiscal", fiscalRows, M, fw, fh, "Sem dados fiscais informados.");
    y += fh + 6;

    // Condições comerciais
    const cond: string[] = [];
    if (consLines.length) cond.push("Os itens consignados serão cobrados conforme o consumo real. Produtos não consumidos deverão ser devolvidos conforme as condições combinadas.");
    if (fin?.paidCents || consLines.length) cond.push("O valor adiantado será abatido do fechamento final.");
    const plan = (o.paymentPlan ?? []) as { method: string; amountCents: number; installments?: number; credit?: { totalCustomerCents: number; interestCents: number }; boleto?: { dueDate?: string; code?: string } }[];
    if (plan.length) {
      const parts = plan.map((p) => {
        let s0 = `${METHOD[p.method] ?? p.method} ${formatBRL(p.amountCents)}`;
        if (p.method === "credit") s0 += ` em ${p.installments ?? 1}x${p.credit?.interestCents ? ` (total com juros ${formatBRL(p.credit.totalCustomerCents)})` : " sem juros"}`;
        if (p.method === "boleto" && p.boleto?.dueDate) s0 += ` com vencimento em ${formatDateBR(p.boleto.dueDate)}`;
        if (p.method === "boleto" && p.boleto?.code) s0 += ` (linha digitável ${p.boleto.code})`;
        return s0;
      });
      cond.push(`Pagamento combinado: ${parts.join("; ")}.`);
    }
    if (extra?.paymentTerms) cond.push(`Condições do cliente: ${extra.paymentTerms}`);
    if (settings.pixKey) cond.push(`Chave PIX: ${settings.pixKey}`);
    if (o.deliveryNotes) cond.push(`Observações de entrega: ${o.deliveryNotes}`);
    if (isDraft) cond.push("Orçamento sujeito a confirmação e à disponibilidade de produtos e equipamentos.");
    const condText = cond.join("\n");
    const ch = 26 + (condText ? hOf(condText, W - 16, 7.5) : 10) + 6;
    ensure(ch);
    box(M, y, W, ch);
    txt("CONDIÇÕES COMERCIAIS", M + 8, y + 9, { font: FB, size: 8.5, color: C.accent });
    txt(condText || "—", M + 8, y + 24, { size: 7.5, width: W - 16 });
    y += ch + 30;

    // Assinaturas
    ensure(30);
    const sw = (W - 8) / 2;
    hline(y, M, M + sw, "#9A9A9A", 0.8);
    hline(y, M + sw + 8, M + W, "#9A9A9A", 0.8);
    txt(settings.tradeName, M, y + 8, { width: sw, align: "center", size: 7.5 });
    txt(cust?.name ?? "Cliente", M + sw + 8, y + 8, { width: sw, align: "center", size: 7.5 });
    y += 24;
  };

  const vias = copies === 2 ? ["1ª via — JK CHOPP", "2ª via — Cliente"] : [null];
  const starts: number[] = [];
  vias.forEach((via, i) => {
    if (i > 0) doc.addPage();
    starts.push(doc.bufferedPageRange().count - 1);
    drawHeader(via);
    drawBody();
  });

  // Rodapé: "JK CHOPP — Documento gerado em …" e paginação por via quando houver mais de uma página.
  const generated = formatDateTimeBR(new Date());
  const total = doc.bufferedPageRange().count;
  for (let pi = 0; pi < total; pi++) {
    doc.switchToPage(pi);
    const k = starts.filter((s0) => s0 <= pi).length - 1;
    const first = starts[k];
    const last = (starts[k + 1] ?? total) - 1;
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const fy = PH - M - 10;
    txt(`${settings.tradeName} — Documento gerado em ${generated} · ${docNumber} · versão ${o.version}`, M, fy, { width: W, align: "center", size: 6.5, color: C.faint });
    if (last > first) txt(`Página ${pi - first + 1} de ${last - first + 1}`, M, fy, { width: W, align: "right", size: 6.5, color: C.faint });
    doc.page.margins.bottom = savedBottom;
  }

  doc.end();
  await done;
  return { bytes: Buffer.concat(chunks), filename: `${isDraft ? "orcamento" : "pedido"}-${o.number}-v${o.version}${pb ? "-pb" : ""}.pdf`, text: written.join("\n") };
}
