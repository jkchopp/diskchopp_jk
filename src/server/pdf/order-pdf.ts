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

const MODALITY: Record<string, string> = { sale: "Venda", consignment: "Consignado", bonus: "Bonificação" };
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
    return { o, cust, items, svcs, eqs, settings, fin };
  });

  const { o, cust, items, svcs, eqs, settings, fin } = data;
  const totals = (o.totals ?? {}) as Partial<OrderTotalsSummary>;
  const doc = new PDFDocument({ size: "A4", margin: 36, bufferPages: true, info: { Title: `Pedido ${o.number} — ${settings.tradeName}`, Author: settings.tradeName, Creator: "DISK CHOPP" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve) => doc.on("end", () => resolve()));
  const written: string[] = [];

  // Grade e paleta. "Laranja econômico": laranja só em títulos, fios e faixas claras (pouca tinta). "P&B": só preto e cinzas.
  const M = 36;
  const PW = doc.page.width;
  const PH = doc.page.height;
  const W = PW - 2 * M;
  const BOTTOM = PH - M - 30; // reserva o rodapé
  const pal =
    color === "pb"
      ? { accent: "#000000", ink: "#111111", muted: "#555555", line: "#BDBDBD", tint: "#F1F1F1", onAccent: "#FFFFFF" }
      : { accent: "#C94402", ink: "#1A1A1A", muted: "#606060", line: "#DCDCDC", tint: "#FFF2EA", onAccent: "#FFFFFF" };
  const F = "Helvetica";
  const FB = "Helvetica-Bold";
  type Align = "left" | "right" | "center";
  type TxtOpts = { width?: number; align?: Align; font?: string; size?: number; color?: string };

  const txt = (s: string, x: number, y0: number, o: TxtOpts = {}) => {
    written.push(s);
    doc.font(o.font ?? F).fontSize(o.size ?? 9).fillColor(o.color ?? pal.ink);
    doc.text(s, x, y0, { width: o.width, align: o.align ?? "left", lineGap: 1 });
    return doc.y;
  };
  const hOf = (s: string, width: number, size = 9, font = F) => {
    doc.font(font).fontSize(size);
    return doc.heightOfString(s, { width, lineGap: 1 });
  };
  const rule = (y0: number, c = pal.line, w = 0.5, x0 = M, x1 = M + W) => {
    doc.moveTo(x0, y0).lineTo(x1, y0).lineWidth(w).strokeColor(c).stroke();
  };
  let y = M;
  const ensure = (h: number, onNewPage?: () => void) => {
    if (y + h <= BOTTOM) return;
    doc.addPage();
    y = M;
    onNewPage?.();
  };
  const section = (title: string) => {
    ensure(40);
    y += 6;
    txt(title.toUpperCase(), M, y, { font: FB, size: 8.5, color: pal.accent });
    y += 13;
  };

  const logo = (() => {
    if (!settings.logoData?.startsWith("data:image/")) return null;
    try {
      return Buffer.from(settings.logoData.split(",")[1] ?? "", "base64");
    } catch {
      return null;
    }
  })();
  const statusText =
    o.status === "draft" ? "ORÇAMENTO · sujeito a alteração" : o.status === "cancelled" ? "PEDIDO CANCELADO" : (ORDER_STATUS_LABEL[o.status as OrderStatus] ?? o.status).toUpperCase();

  // ── Cabeçalho: identidade à esquerda, quadro do pedido à direita.
  const drawHeader = (via: string | null) => {
    y = M;
    let x = M;
    let drewLogo = false;
    if (logo) {
      try {
        doc.image(logo, M, y, { fit: [70, 52] });
        x = M + 82;
        drewLogo = true;
      } catch {
        drewLogo = false;
      }
    }
    if (!drewLogo) {
      doc.roundedRect(M, y, 46, 46, 9).fill(pal.accent);
      txt("JK", M, y + 15, { width: 46, align: "center", font: FB, size: 16, color: pal.onAccent });
      x = M + 58;
    }
    const boxW = 180;
    const bx = M + W - boxW;
    const leftW = bx - x - 14;
    let ly = txt(settings.tradeName, x, y, { font: FB, size: 15, width: leftW });
    const company = [
      [settings.legalName, settings.document ? `CNPJ ${formatTaxId(settings.document)}` : ""].filter(Boolean).join(" · "),
      [settings.address, [settings.city, settings.state].filter(Boolean).join("/")].filter(Boolean).join(" · "),
      [settings.phone, settings.email].filter(Boolean).join(" · "),
    ].filter(Boolean);
    for (const line of company) ly = txt(line, x, ly + 1, { size: 8, color: pal.muted, width: leftW });

    if (via) txt(via.toUpperCase(), bx, y - 13, { width: boxW, align: "right", font: FB, size: 7.5, color: pal.accent });
    const bh = 72;
    doc.roundedRect(bx, y, boxW, bh, 6).lineWidth(0.8).strokeColor(pal.accent).stroke();
    txt("PEDIDO", bx + 12, y + 9, { font: FB, size: 7.5, color: pal.muted });
    txt(`Nº ${o.number}`, bx + 12, y + 19, { font: FB, size: 19, width: boxW - 24 });
    txt(`Emissão ${formatDateTimeBR(new Date())} · versão ${o.version}`, bx + 12, y + 42, { size: 7.5, color: pal.muted, width: boxW - 24 });
    txt(statusText, bx + 12, y + 54, { font: FB, size: 7.5, color: o.status === "cancelled" ? "#B00020" : pal.accent, width: boxW - 24 });
    y = Math.max(ly, y + bh) + 10;
    rule(y, pal.accent, 1.4);
    y += 12;
  };

  // ── Quadros de informação lado a lado.
  type Info = [string, string | null | undefined][];
  const infoHeight = (rows: Info, w: number) => 24 + rows.reduce((a, [, v]) => a + Math.max(hOf(v ?? "", w - 96), 10) + 4, 0) + 4;
  const drawInfo = (title: string, rows: Info, x: number, w: number, h: number) => {
    doc.roundedRect(x, y, w, h, 6).lineWidth(0.6).strokeColor(pal.line).stroke();
    txt(title.toUpperCase(), x + 10, y + 9, { font: FB, size: 7.5, color: pal.accent });
    let ry = y + 24;
    for (const [k, v] of rows) {
      txt(k, x + 10, ry + 0.5, { size: 7.5, color: pal.muted, width: 78 });
      const end = txt(v ?? "", x + 90, ry, { size: 9, width: w - 100 });
      ry = Math.max(end, ry + 10) + 4;
    }
  };
  const clean = (rows: Info) => rows.filter(([, v]) => v && String(v).trim()) as Info;

  const addr = addressLine(o.deliveryAddress as Address);
  const clientRows = clean([
    ["Cliente", cust?.name],
    ["Razão social", cust?.legalName && cust.legalName !== cust.name ? cust.legalName : null],
    [cust?.document && cust.document.replace(/\W/g, "").length > 11 ? "CNPJ" : "CPF", cust?.document ? formatTaxId(cust.document) : null],
    ["Telefone", cust?.phone],
    ["Data do pedido", formatDateBR(o.orderDate)],
  ]);
  const deliveryRows = clean([
    ["Evento", o.eventDate ? `${formatDateBR(o.eventDate)}${o.eventStart ? ` · ${o.eventStart.slice(0, 5)}` : ""}${o.eventEnd ? ` às ${o.eventEnd.slice(0, 5)}` : ""}` : null],
    ["Local", o.eventLocation],
    ["Endereço", addr],
    ["Entrega", o.deliveryDate ? `${formatDateBR(o.deliveryDate)}${o.deliveryWindowStart ? ` · ${o.deliveryWindowStart.slice(0, 5)}–${o.deliveryWindowEnd?.slice(0, 5) || "—"}` : ""}` : null],
    ["Recolhimento", o.pickupDate ? `${formatDateBR(o.pickupDate)}${o.pickupTime ? ` · ${o.pickupTime.slice(0, 5)}` : ""}` : null],
    ["Contato no local", [o.onsiteContactName, o.onsiteContactPhone].filter(Boolean).join(" · ")],
  ]);

  // ── Tabela com cabeçalho repetido em quebra de página.
  type Col = { label: string; w: number; align?: Align };
  const table = (cols: Col[], rows: string[][]) => {
    const head = () => {
      doc.rect(M, y, W, 18).fill(pal.tint);
      let cx = M;
      for (const c of cols) {
        txt(c.label, cx + 6, y + 5.5, { font: FB, size: 7.5, width: c.w - 12, align: c.align, color: pal.ink });
        cx += c.w;
      }
      y += 18;
    };
    ensure(40);
    head();
    for (const row of rows) {
      const rh = Math.max(...row.map((cell, i) => hOf(cell, cols[i].w - 12))) + 10;
      ensure(rh, head);
      let cx = M;
      row.forEach((cell, i) => {
        txt(cell, cx + 6, y + 5, { width: cols[i].w - 12, align: cols[i].align });
        cx += cols[i].w;
      });
      y += rh;
      rule(y);
    }
  };

  const drawBody = () => {
    // Cliente | Evento e entrega
    const gap = 12;
    if (deliveryRows.length) {
      const cw = (W - gap) / 2;
      const h = Math.max(infoHeight(clientRows, cw), infoHeight(deliveryRows, cw));
      ensure(h);
      drawInfo("Cliente", clientRows, M, cw, h);
      drawInfo(o.eventDate ? "Evento e entrega" : "Entrega", deliveryRows, M + cw + gap, cw, h);
      y += h + 8;
    } else {
      const h = infoHeight(clientRows, W);
      ensure(h);
      drawInfo("Cliente", clientRows, M, W, h);
      y += h + 8;
    }

    section("Produtos");
    table(
      [
        { label: "Descrição", w: 199 },
        { label: "Modalidade", w: 72 },
        { label: "Qtd.", w: 40, align: "right" },
        { label: "Preço/L", w: 70, align: "right" },
        { label: "Valor unit.", w: 70, align: "right" },
        { label: "Total", w: 72, align: "right" },
      ],
      items.map(({ i, brand, name }) => [
        `${brand} · ${name}\nBarril ${i.liters} L`,
        MODALITY[i.modality] ?? i.modality,
        String(i.quantity),
        i.modality === "bonus" ? "—" : formatPerLiter(i.pricePerLiterE4),
        i.modality === "bonus" ? "R$ 0,00" : formatBRL(i.barrelCents),
        i.modality === "bonus" ? "R$ 0,00" : i.modality === "consignment" ? `${formatBRL(i.barrelCents * i.quantity)}*` : formatBRL(i.lineCents),
      ]),
    );
    if (items.some((x) => x.i.modality === "consignment")) {
      ensure(14);
      y = txt("* Consignado: valor potencial. É cobrado somente o que for consumido; barris devolvidos não são cobrados.", M, y + 4, { size: 7.5, color: pal.muted, width: W }) + 2;
    }
    if (items.some((x) => x.i.modality === "bonus")) {
      ensure(14);
      y = txt("Bonificação: sem cobrança (R$ 0,00).", M, y + 2, { size: 7.5, color: pal.muted, width: W }) + 2;
    }

    if (svcs.length) {
      section("Serviços técnicos");
      table(
        [
          { label: "Serviço", w: 343 },
          { label: "Qtd.", w: 60, align: "right" },
          { label: "Valor", w: 120, align: "right" },
        ],
        svcs.map(({ s, name }) => [`${name}${s.description ? ` — ${s.description}` : ""}`, String(s.quantity), s.charged ? formatBRL(s.unitCents * s.quantity) : "Sem cobrança"]),
      );
    }
    if (eqs.length) {
      section("Equipamentos");
      table(
        [
          { label: "Código", w: 80 },
          { label: "Equipamento", w: 263 },
          { label: "Modalidade", w: 180 },
        ],
        eqs.map((e) => [e.code, e.name, e.mode === "fixed" ? "Fixo no cliente (comodato)" : "Temporário"]),
      );
    }

    // ── Totais (direita) + pagamento e observações (esquerda).
    const tl: [string, number, "total" | "strong" | null][] = [];
    const add = (k: string, v: number | undefined | null, kind: "total" | "strong" | null = null) => {
      if (v !== undefined && v !== null) tl.push([k, v, kind]);
    };
    add("Subtotal de vendas", totals.salesSubtotalCents);
    if (totals.servicesTotalCents) add("Serviços", totals.servicesTotalCents);
    if (totals.deliveryFeeCents) add("Taxa de entrega", totals.deliveryFeeCents);
    if (totals.additionsTotalCents) add("Acréscimos", totals.additionsTotalCents);
    if (totals.discountCents) add("Desconto", -totals.discountCents);
    add("Total do pedido", totals.dueTotalCents, "total");
    if (totals.consignedPotentialCents) add("Potencial consignado*", totals.consignedPotentialCents);
    if (fin) {
      add("Cobrado até agora", fin.dueCents);
      add("Recebido", fin.paidCents);
      add("Saldo a pagar", Math.max(0, fin.openCents), "strong");
    }

    const plan = (o.paymentPlan ?? []) as { method: string; amountCents: number; installments?: number; credit?: { totalCustomerCents: number; interestCents: number }; boleto?: { dueDate?: string; code?: string } }[];
    const payLines: string[] = [];
    for (const p of plan) {
      let s = `${METHOD[p.method] ?? p.method}: ${formatBRL(p.amountCents)}`;
      if (p.method === "credit") s += ` em ${p.installments ?? 1}x${p.credit?.interestCents ? ` (total com juros ${formatBRL(p.credit.totalCustomerCents)})` : " sem juros"}`;
      if (p.method === "boleto" && p.boleto?.dueDate) s += ` · vencimento ${formatDateBR(p.boleto.dueDate)}`;
      payLines.push(s);
      if (p.method === "boleto" && p.boleto?.code) payLines.push(`Linha digitável: ${p.boleto.code}`);
    }
    if (settings.pixKey) payLines.push(`Chave PIX: ${settings.pixKey}`);

    const TW = 220;
    const LW = W - TW - 18;
    const rowH = 16;
    const totalsH = tl.length * rowH + 8;
    const leftH =
      (payLines.length ? 14 + payLines.reduce((a, l) => a + hOf(l, LW) + 2, 0) : 0) + (o.deliveryNotes ? 22 + hOf(o.deliveryNotes, LW) : 0);
    y += 10;
    ensure(Math.max(totalsH, leftH) + 4);
    const top = y;

    // Totais
    const tx = M + W - TW;
    doc.roundedRect(tx, top, TW, totalsH, 6).lineWidth(0.6).strokeColor(pal.line).stroke();
    let ty = top + 4;
    for (const [k, v, kind] of tl) {
      if (kind === "total") doc.rect(tx + 1, ty, TW - 2, rowH).fill(pal.tint);
      const font = kind ? FB : F;
      const c = kind === "total" ? pal.accent : pal.ink;
      txt(k, tx + 10, ty + 4, { font, size: kind === "total" ? 9.5 : 8.5, color: kind === "total" ? pal.ink : pal.ink, width: TW - 110 });
      txt(formatBRL(v), tx + TW - 110, ty + 4, { font, size: kind === "total" ? 9.5 : 8.5, color: c, width: 100, align: "right" });
      ty += rowH;
    }

    // Pagamento e observações
    let lyy = top;
    if (payLines.length) {
      txt("PAGAMENTO COMBINADO", M, lyy, { font: FB, size: 8.5, color: pal.accent });
      lyy += 14;
      for (const l of payLines) lyy = txt(l, M, lyy, { size: 8.5, width: LW }) + 2;
    }
    if (o.deliveryNotes) {
      lyy += 8;
      txt("OBSERVAÇÕES DE ENTREGA", M, lyy, { font: FB, size: 8.5, color: pal.accent });
      lyy = txt(o.deliveryNotes, M, lyy + 14, { size: 8.5, width: LW }) + 2;
    }
    y = Math.max(top + totalsH, lyy) + 6;

    // ── Assinaturas (recebimento do pedido).
    ensure(64);
    y += 34;
    const sw = (W - 40) / 2;
    rule(y, pal.ink, 0.6, M, M + sw);
    rule(y, pal.ink, 0.6, M + sw + 40, M + W);
    txt(`${settings.tradeName} — responsável`, M, y + 4, { size: 7.5, color: pal.muted, width: sw, align: "center" });
    txt("Cliente — nome, assinatura e data", M + sw + 40, y + 4, { size: 7.5, color: pal.muted, width: sw, align: "center" });
    y += 20;
  };

  const vias = copies === 2 ? ["1ª via — JK CHOPP", "2ª via — Cliente"] : [null];
  const starts: number[] = [];
  vias.forEach((via, i) => {
    if (i > 0) doc.addPage();
    starts.push(doc.bufferedPageRange().count - 1);
    drawHeader(via);
    drawBody();
  });

  // ── Rodapé em todas as páginas: identificação, via e "Página x de y" dentro da via.
  const total = doc.bufferedPageRange().count;
  for (let pi = 0; pi < total; pi++) {
    doc.switchToPage(pi);
    const k = starts.filter((s0) => s0 <= pi).length - 1;
    const first = starts[k];
    const last = (starts[k + 1] ?? total) - 1;
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // escrever no rodapé sem criar página
    const fy = PH - M - 16;
    rule(fy, pal.line, 0.5);
    txt(`Gerado pelo DISK CHOPP · ${settings.tradeName} · Pedido Nº ${o.number} · versão ${o.version}`, M, fy + 5, { size: 7, color: pal.muted, width: W * 0.7 });
    const via = vias[k];
    txt(`${via ? `${via} · ` : ""}Página ${pi - first + 1} de ${last - first + 1}`, M + W * 0.5, fy + 5, { size: 7, color: pal.muted, width: W * 0.5, align: "right" });
    doc.page.margins.bottom = savedBottom;
  }

  doc.end();
  await done;
  return { bytes: Buffer.concat(chunks), filename: `pedido-${o.number}-v${o.version}${color === "pb" ? "-pb" : ""}.pdf`, text: written.join("\n") };
}
