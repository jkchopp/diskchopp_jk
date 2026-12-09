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
      .select({ i: orderItems, brand: products.brand, name: products.name, beerType: products.beerType })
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
  const docTitle = isDraft ? "ORÇAMENTO" : "ORDEM DE SERVIÇO";
  const docNumber = `${isDraft ? "ORC" : "PED"}-${String(o.orderDate).slice(0, 7).replace("-", "")}-${String(o.number).padStart(5, "0")}`;
  const doc = new PDFDocument({ size: "A4", margin: 36, bufferPages: true, info: { Title: `${isDraft ? "Orçamento" : "Ordem de serviço"} ${docNumber} — ${settings.tradeName}`, Author: settings.tradeName, Creator: "DISK CHOPP" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve) => doc.on("end", () => resolve()));
  const written: string[] = [];

  // Modelo "Ordem de Serviço — Comodato e Fornecimento" da JK CHOPP. "Preto e branco": mesma estrutura em tons de cinza.
  const pb = color === "pb";
  const M = 40;
  const PW = doc.page.width;
  const PH = doc.page.height;
  const W = PW - 2 * M;
  const BOTTOM = PH - 46;
  const C = pb
    ? { accent: "#111111", accentFill: "#3A3A3A", onAccent: "#FFFFFF", soft: "#F2F2F2", softLine: "#D0D0D0", ink: "#111111", label: "#555555", muted: "#6B6B6B", line: "#D9D9D9", card: "#F6F6F6", zebra: "#FAFAFA", good: "#111111", bad: "#111111", cons: "#333333" }
    : { accent: "#C2570F", accentFill: "#E8792A", onAccent: "#FFFFFF", soft: "#FFF3EA", softLine: "#F6D3BA", ink: "#1F1F1F", label: "#555555", muted: "#6B6B6B", line: "#E2E2E2", card: "#F6F6F6", zebra: "#FAFAFA", good: "#1E8A4A", bad: "#C62828", cons: "#1F4FB5" };
  const F = "Helvetica";
  const FB = "Helvetica-Bold";
  type Align = "left" | "right" | "center";
  type TxtOpts = { width?: number; align?: Align; font?: string; size?: number; color?: string };

  const txt = (s: string, x: number, y0: number, o: TxtOpts = {}) => {
    written.push(s);
    doc.font(o.font ?? F).fontSize(o.size ?? 8.5).fillColor(o.color ?? C.ink);
    doc.text(s, x, y0, { width: o.width, align: o.align ?? "left", lineGap: 1.5 });
    return doc.y;
  };
  const hOf = (s: string, width: number, size = 8.5, font = F) => {
    doc.font(font).fontSize(size);
    return doc.heightOfString(s, { width, lineGap: 1.5 });
  };
  const hline = (y0: number, x0: number, x1: number, c: string, w = 0.6) => doc.moveTo(x0, y0).lineTo(x1, y0).lineWidth(w).strokeColor(c).stroke();
  const card = (x: number, y0: number, w: number, h: number, fill: string, stroke: string | null = C.line, r = 6) => {
    doc.roundedRect(x, y0, w, h, r).fill(fill);
    if (stroke) doc.roundedRect(x, y0, w, h, r).lineWidth(0.6).strokeColor(stroke).stroke();
  };
  const label = (s: string, x: number, y0: number, w: number, c = C.label) => txt(s.toUpperCase(), x, y0, { font: FB, size: 6.5, color: c, width: w });

  let y = M;
  const topBar = () => doc.rect(0, 0, PW, 6).fill(C.accentFill);
  const ensure = (h: number, onNewPage?: () => void) => {
    if (y + h <= BOTTOM) return false;
    doc.addPage();
    topBar();
    y = M;
    onNewPage?.();
    return true;
  };
  const section = (title: string, need = 60) => {
    ensure(need);
    txt(title.toUpperCase(), M, y, { font: FB, size: 8.5, color: C.accent });
    y += 12;
    hline(y, M, M + W, C.softLine, 0.8);
    y += 5;
  };

  const logo = (() => {
    if (!settings.logoData?.startsWith("data:image/")) return null;
    try {
      return Buffer.from(settings.logoData.split(",")[1] ?? "", "base64");
    } catch {
      return null;
    }
  })();
  const hhmm = (t?: string | null) => (t ? t.slice(0, 5) : "");
  const statusLabel = (ORDER_STATUS_LABEL[o.status as OrderStatus] ?? o.status).toUpperCase();

  // ── Cabeçalho
  const drawHeader = (via: string | null) => {
    topBar();
    y = 22;
    if (via) {
      doc.font(FB).fontSize(6.5);
      const vw = Math.max(doc.widthOfString(via.toUpperCase()) + 28, 96);
      doc.roundedRect(M, y, vw, 16, 8).fill(C.soft);
      txt(via.toUpperCase(), M, y + 5, { width: vw, align: "center", font: FB, size: 6.5, color: C.accent });
    }
    // Direita: título, número, datas e status
    const rx = M + W * 0.5;
    const rw = W * 0.5;
    txt(docTitle, rx, y + 2, { width: rw, align: "right", font: FB, size: 15 });
    txt(isDraft ? "PROPOSTA DE FORNECIMENTO" : "COMODATO E FORNECIMENTO", rx, y + 21, { width: rw, align: "right", font: FB, size: 7.5, color: C.muted });
    txt(docNumber, rx, y + 37, { width: rw, align: "right", font: FB, size: 11, color: C.accent });
    txt(`Pedido: ${formatDateBR(o.orderDate)}  ·  Emitida: ${formatDateBR(new Date().toISOString().slice(0, 10))}`, rx, y + 52, { width: rw, align: "right", size: 6.8, color: C.muted });
    doc.font(FB).fontSize(6.5);
    const sw = doc.widthOfString(statusLabel) + 26;
    const sx = M + W - sw;
    doc.roundedRect(sx, y + 64, sw, 18, 9).fill(C.soft);
    doc.roundedRect(sx, y + 64, sw, 18, 9).lineWidth(0.6).strokeColor(C.softLine).stroke();
    txt(statusLabel, sx, y + 70, { width: sw, align: "center", font: FB, size: 6.5, color: o.status === "cancelled" ? C.bad : C.accent });

    // Esquerda: logo e dados da empresa
    const ly0 = y + 26;
    let drew = false;
    if (logo) {
      try {
        doc.image(logo, M, ly0, { fit: [50, 50] });
        drew = true;
      } catch {
        drew = false;
      }
    }
    if (!drew) {
      doc.rect(M, ly0, 50, 50).fill("#111111");
      txt("JK", M, ly0 + 16, { width: 50, align: "center", font: FB, size: 16, color: pb ? "#FFFFFF" : "#E2B33C" });
    }
    const tx = M + 60;
    const tw = W * 0.5 - 60;
    let ty = txt(settings.tradeName, tx, ly0 + 2, { font: FB, size: 14, color: C.accent, width: tw });
    const l1 = [settings.document ? `CNPJ: ${formatTaxId(settings.document)}` : "", settings.phone ? `Tel: ${settings.phone}` : ""].filter(Boolean).join("  ·  ");
    const addr = [settings.address, [settings.city, settings.state].filter(Boolean).join("/")].filter(Boolean).join(" — ");
    const l2 = [settings.email, addr].filter(Boolean).join("  ·  ");
    if (l1) ty = txt(l1, tx, ty + 2, { size: 7.5, color: C.muted, width: tw });
    if (l2) ty = txt(l2, tx, ty + 1, { size: 6.8, color: C.muted, width: tw });
    y = Math.max(ty, ly0 + 50, y + 84) + 6;
    hline(y, M, M + W, C.accentFill, 1);
    y += 10;
  };

  // ── Dados do cliente
  const docDigits = (cust?.document ?? "").replace(/\D/g, "");
  const regAddr = addressLine((extra?.registeredAddress && Object.keys(extra.registeredAddress).length ? extra.registeredAddress : extra?.address) as Address);
  const delivAddr = addressLine(o.deliveryAddress as Address);
  const drawClient = () => {
    const name = (cust?.legalName && cust.legalName !== cust.name ? `${cust.name} — ${cust.legalName}` : cust?.name ?? "—").toUpperCase();
    const pad = 14;
    const iw = W - 2 * pad;
    const half = iw / 2;
    const addrH = Math.max(hOf(regAddr || "—", half - 10, 8), hOf(delivAddr || "—", half - 10, 8));
    const h = 9 + 10 + hOf(name, iw, 10.5, FB) + 4 + 10 + 12 + 4 + 10 + addrH + 9;
    section("Dados do cliente", h + 20);
    card(M, y, W, h, C.card);
    let cy = y + 9;
    label("Nome / Razão social", M + pad, cy, iw);
    cy = txt(name, M + pad, cy + 10, { font: FB, size: 10.5, width: iw }) + 4;
    label(docDigits.length > 11 ? "CNPJ" : docDigits ? "CPF" : "CPF / CNPJ", M + pad, cy, half);
    label("Telefone", M + pad + half, cy, half);
    txt(cust?.document ? formatTaxId(cust.document) : "—", M + pad, cy + 10, { font: FB, size: 8.5, width: half });
    txt(cust?.phone || "—", M + pad + half, cy + 10, { font: FB, size: 8.5, width: half });
    cy += 10 + 12 + 4;
    label("Endereço cadastral", M + pad, cy, half);
    label("Endereço de entrega", M + pad + half, cy, half);
    txt(regAddr || "—", M + pad, cy + 10, { size: 8, width: half - 10 });
    txt(delivAddr || regAddr || "—", M + pad + half, cy + 10, { size: 8, width: half - 10 });
    y += h + 10;
  };

  // ── Informações operacionais
  const drawOps = () => {
    const delivery = o.deliveryDate ? `${formatDateBR(o.deliveryDate)}${o.deliveryWindowStart ? ` · ${hhmm(o.deliveryWindowStart)}` : ""}` : "A combinar";
    const pickup = o.pickupDate ? `${formatDateBR(o.pickupDate)}${o.pickupTime ? ` · ${hhmm(o.pickupTime)}` : ""}` : "Não se aplica";
    const cards: [string, string, boolean][] = [
      ["Data do pedido", formatDateBR(o.orderDate), false],
      ["Entrega prevista", delivery, true],
      ["Recolha prevista", pickup, false],
    ];
    const eventText = o.eventDate
      ? [`${formatDateBR(o.eventDate)}${o.eventStart ? ` · ${hhmm(o.eventStart)}${o.eventEnd ? ` às ${hhmm(o.eventEnd)}` : ""}` : ""}`, o.eventLocation].filter(Boolean).join(" · ")
      : "";
    const contact = [o.onsiteContactName, o.onsiteContactPhone].filter(Boolean).join(" · ") || cust?.phone || "—";
    const wideW = W * 0.62;
    const softH = 10 + 10 + Math.max(hOf(delivAddr || regAddr || "—", wideW - 28, 8), hOf(contact, W - wideW - 14, 8)) + (eventText ? 6 + 10 + hOf(eventText, W - 28, 8) : 0) + 9;
    section("Informações operacionais", 42 + 8 + softH + 20);
    const gap = 10;
    const cw = (W - 2 * gap) / 3;
    cards.forEach(([k, v, hl], i) => {
      const x = M + i * (cw + gap);
      card(x, y, cw, 42, "#FFFFFF");
      label(k, x + 14, y + 9, cw - 28);
      txt(v, x + 14, y + 22, { font: FB, size: 9, color: hl && !pb ? C.accent : C.ink, width: cw - 28 });
    });
    y += 42 + 8;
    card(M, y, W, softH, C.soft, null);
    let sy = y + 10;
    label("Endereço de entrega", M + 14, sy, wideW - 28, C.accent);
    label("Contato no local", M + wideW, sy, W - wideW - 14, C.accent);
    const a = txt(delivAddr || regAddr || "—", M + 14, sy + 10, { size: 8, width: wideW - 28 });
    const b = txt(contact, M + wideW, sy + 10, { size: 8, width: W - wideW - 14 });
    sy = Math.max(a, b) + 6;
    if (eventText) {
      label("Evento", M + 14, sy, W - 28, C.accent);
      txt(eventText, M + 14, sy + 10, { size: 8, width: W - 28 });
    }
    y += softH + 10;
  };

  // ── Tabelas de produtos
  type Line = { title: string; sub: string; note?: string; qty: string; unit: string; total: string };
  const colX = { desc: M + 14, qty: M + W * 0.6, unit: M + W * 0.73, total: M + W * 0.84 };
  const colW = { desc: W * 0.6 - 24, qty: W * 0.13, unit: W * 0.11, total: W * 0.16 - 14 };
  const tableHead = () => {
    if (pb) card(M, y, W, 20, "#E6E6E6", null, 5);
    else card(M, y, W, 20, C.accentFill, null, 5);
    const hc = pb ? C.ink : C.onAccent;
    txt("PRODUTO / DESCRIÇÃO", colX.desc, y + 7, { font: FB, size: 6.8, color: hc, width: colW.desc });
    txt("QTD / UNIDADE", colX.qty, y + 7, { font: FB, size: 6.8, color: hc, width: colW.qty });
    txt("UNITÁRIO", colX.unit, y + 7, { font: FB, size: 6.8, color: hc, width: colW.unit, align: "center" });
    txt("TOTAL", colX.total, y + 7, { font: FB, size: 6.8, color: hc, width: colW.total, align: "right" });
    y += 20;
  };
  const rowH = (l: Line) => 8 + hOf(l.title, colW.desc, 9, FB) + 2 + hOf(l.sub, colW.desc, 7) + (l.note ? 2 + hOf(l.note, colW.desc, 6.8) : 0) + 8;
  const productTable = (title: string, lines: Line[], subtotalLabel: string | null, subtotal: number | null) => {
    if (!lines.length) return;
    section(title, 17 + 20 + rowH(lines[0]) + 26);
    tableHead();
    lines.forEach((l, idx) => {
      const h = rowH(l);
      if (ensure(h)) tableHead();
      if (idx % 2 === 0) doc.rect(M, y, W, h).fill(C.zebra);
      let ty = txt(l.title, colX.desc, y + 8, { font: FB, size: 9, width: colW.desc });
      ty = txt(l.sub, colX.desc, ty + 2, { size: 7, color: C.muted, width: colW.desc });
      if (l.note) txt(l.note, colX.desc, ty + 2, { size: 6.8, color: C.cons, width: colW.desc });
      txt(l.qty, colX.qty, y + 9, { size: 7.5, width: colW.qty });
      txt(l.unit, colX.unit, y + 9, { size: 8, width: colW.unit, align: "center" });
      txt(l.total, colX.total, y + 9, { font: FB, size: 8, width: colW.total, align: "right" });
      y += h;
      if (idx < lines.length - 1) hline(y, M, M + W, C.line, 0.5);
    });
    if (subtotalLabel && subtotal !== null) {
      ensure(26);
      card(M, y, W, 26, C.soft, null, 5);
      txt(subtotalLabel.toUpperCase(), colX.desc, y + 9.5, { font: FB, size: 7.5, color: C.accent, width: W * 0.6 });
      txt(formatBRL(subtotal), colX.total - 40, y + 8, { font: FB, size: 10, color: C.accent, width: colW.total + 40, align: "right" });
      y += 26;
    }
    y += 10;
  };

  const productLine = (x: (typeof items)[number], note?: string): Line => {
    const { i, brand, name, beerType } = x;
    const bonus = i.modality === "bonus";
    const lineTotal = bonus ? 0 : i.modality === "consignment" ? i.barrelCents * i.quantity : i.lineCents;
    return {
      title: name.toUpperCase(),
      sub: `${beerType} · ${i.liters}L/barril · ${brand.toUpperCase()} · ${formatPerLiter(i.pricePerLiterE4)}`,
      note,
      qty: `${i.quantity} ${i.quantity === 1 ? "barril" : "barris"} · ${i.liters}L`,
      unit: formatBRL(bonus ? 0 : i.barrelCents),
      total: formatBRL(lineTotal),
    };
  };
  const sale = items.filter((x) => x.i.modality === "sale");
  const cons = items.filter((x) => x.i.modality === "consignment");
  const bonus = items.filter((x) => x.i.modality === "bonus");
  const sum = (xs: typeof items, f: (x: (typeof items)[number]) => number) => xs.reduce((a, x) => a + f(x), 0);

  const drawProducts = () => {
    productTable("Produtos vendidos", sale.map((x) => productLine(x)), "Subtotal dos produtos vendidos", sum(sale, (x) => x.i.lineCents));
    productTable(
      "Produtos em consignação",
      cons.map((x) => productLine(x, "Valor estimado — cobrado conforme o consumo apurado no recolhimento.")),
      "Potencial em consignação (estimado)",
      sum(cons, (x) => x.i.barrelCents * x.i.quantity),
    );
    productTable("Bonificação", bonus.map((x) => productLine(x, "Sem cobrança.")), null, null);
    productTable(
      "Serviços técnicos",
      svcs.map(({ s, name }) => ({
        title: name.toUpperCase(),
        sub: s.description || (s.charged ? "Serviço" : "Serviço sem cobrança"),
        qty: `${s.quantity} un.`,
        unit: s.charged ? formatBRL(s.unitCents) : "R$ 0,00",
        total: s.charged ? formatBRL(s.unitCents * s.quantity) : "R$ 0,00",
      })),
      svcs.some((x) => x.s.charged) ? "Subtotal dos serviços" : null,
      svcs.reduce((a, { s }) => a + (s.charged ? s.unitCents * s.quantity : 0), 0),
    );
    productTable(
      "Equipamentos em comodato",
      eqs.map((e) => ({
        title: e.name.toUpperCase(),
        sub: `Código ${e.code} · ${e.mode === "fixed" ? "Fixo no cliente" : "Temporário — retorna no recolhimento"}`,
        qty: "1 un.",
        unit: "—",
        total: "Comodato",
      })),
      null,
      null,
    );
    if (!items.length && !svcs.length && !eqs.length) {
      section("Produtos vendidos", 40);
      txt("Nenhum produto lançado.", M, y, { size: 8, color: C.muted });
      y += 20;
    }
  };

  // ── Resumo financeiro
  const plan = (o.paymentPlan ?? []) as { method: string; amountCents: number; installments?: number; credit?: { totalCustomerCents: number; interestCents: number }; boleto?: { dueDate?: string; code?: string } }[];
  const due = totals.dueTotalCents ?? 0;
  const consigned = totals.consignedPotentialCents ?? 0;
  const paid = fin?.paidCents ?? 0;
  const open = fin ? Math.max(0, fin.openCents) : due;
  const toCharge = fin ? fin.dueCents : due;
  const finStatus = isDraft ? "Orçamento — aguardando confirmação" : o.status === "cancelled" ? "Pedido cancelado" : due > 0 && paid >= due ? "Pago" : paid > 0 ? "Pago parcialmente" : "Aguardando pagamento";
  const methods = plan.length
    ? plan
        .map((p) => {
          let s0 = METHOD[p.method] ?? p.method;
          if (p.method === "credit") s0 += ` ${p.installments ?? 1}x`;
          if (p.method === "boleto" && p.boleto?.dueDate) s0 += ` (venc. ${formatDateBR(p.boleto.dueDate)})`;
          return plan.length > 1 ? `${s0} ${formatBRL(p.amountCents)}` : s0;
        })
        .join(" + ")
    : "A combinar";

  const drawFinance = () => {
    const gap = 10;
    const cw = (W - 2 * gap) / 3;
    const cardsData: [string, string][] = [
      ["Itens do pedido", formatBRL(due)],
      ["Forma de pagamento", methods],
      ["Status financeiro", finStatus],
    ];
    const ch = Math.max(40, ...cardsData.map(([, v]) => 22 + hOf(v, cw - 28, 8.5, FB) + 9));
    const extras: [string, number][] = [];
    if (totals.salesSubtotalCents !== undefined && (totals.servicesTotalCents || totals.deliveryFeeCents || totals.additionsTotalCents || totals.discountCents)) extras.push(["Produtos", totals.salesSubtotalCents]);
    if (totals.servicesTotalCents) extras.push(["Serviços", totals.servicesTotalCents]);
    if (totals.deliveryFeeCents) extras.push(["Taxa de entrega", totals.deliveryFeeCents]);
    if (totals.additionsTotalCents) extras.push(["Acréscimos", totals.additionsTotalCents]);
    if (totals.discountCents) extras.push(["Desconto", -totals.discountCents]);
    if (consigned) extras.push(["Consignação potencial", consigned]);
    if (fin && fin.dueCents !== due) extras.push(["Consumido / outras cobranças", fin.dueCents - due]);
    const showPaid = showReceived && !isDraft;
    const blockH = Math.max(44, extras.length * 13) + (showPaid ? 20 : 0);
    section("Resumo financeiro", ch + 10 + blockH + 26);
    cardsData.forEach(([k, v], i) => {
      const x = M + i * (cw + gap);
      card(x, y, cw, ch, C.card);
      label(k, x + 14, y + 9, cw - 28);
      txt(v, x + 14, y + 22, { font: FB, size: 8.5, width: cw - 28 });
    });
    y += ch + 10;
    const bx = M + W * 0.48;
    const bw = W * 0.52;
    // Composição à esquerda (quando houver mais que produtos)
    let ey = y + 4;
    for (const [k, v] of extras) {
      txt(k, M, ey, { size: 7.5, color: C.muted, width: W * 0.28 });
      txt(formatBRL(v), M + W * 0.28, ey, { size: 7.5, width: W * 0.16, align: "right" });
      ey += 13;
    }
    if (pb) card(bx, y, bw, 44, "#FFFFFF", "#111111", 6);
    else card(bx, y, bw, 44, C.accentFill, null, 6);
    const tc = pb ? C.ink : C.onAccent;
    txt(isDraft ? "TOTAL DO ORÇAMENTO" : "TOTAL A COBRAR", bx + 18, y + 18, { font: FB, size: 8.5, color: tc, width: bw * 0.5 });
    txt(formatBRL(toCharge), bx + bw * 0.4, y + 14, { font: FB, size: 15, color: tc, width: bw * 0.6 - 18, align: "right" });
    y += 44 + 7;
    if (showPaid) {
      doc.font(FB).fontSize(7.5).fillColor(C.good).text("Total pago  ", bx, y, { continued: true }).font(FB).text(formatBRL(paid));
      written.push(`Total pago ${formatBRL(paid)}`);
      txt(`Saldo a pagar  ${formatBRL(open)}`, bx, y, { font: FB, size: 7.5, color: C.bad, width: bw, align: "right" });
      y += 14;
    }
    y = Math.max(y, ey) + 10;
  };

  // ── Observações, termo e assinaturas
  const drawTerms = () => {
    if (o.deliveryNotes) {
      const h = 10 + hOf(o.deliveryNotes, W - 28, 8) + 10;
      section("Observações de entrega", h + 20);
      card(M, y, W, h, "#FFFFFF");
      txt(o.deliveryNotes, M + 14, y + 10, { size: 8, width: W - 28 });
      y += h + 10;
    }
    const parts = [
      "Esta Ordem formaliza o fornecimento dos produtos e serviços descritos, obrigando o CLIENTE ao pagamento dos valores e condições acordadas. O CLIENTE declara receber os produtos conforme descritos e que a conferência foi realizada no ato da entrega. Qualquer divergência deverá ser comunicada imediatamente ao entregador responsável. O pagamento segue a condição registrada no pedido. Na ausência de condição específica, o prazo será de 7 (sete) dias corridos a partir da entrega. Em casos de boleto, tolerância de 3 (três) dias corridos após o vencimento.",
    ];
    if (cons.length) parts.push("Os produtos em consignação serão cobrados conforme o consumo apurado no recolhimento; os não consumidos devem ser devolvidos lacrados.");
    if (eqs.length) parts.push("Os equipamentos cedidos em comodato permanecem propriedade da JK CHOPP e devem ser devolvidos nas mesmas condições em que foram entregues.");
    if (extra?.paymentTerms) parts.push(`Condição combinada com o cliente: ${extra.paymentTerms}.`);
    parts.push("Ao assinar, o CLIENTE declara estar ciente e de acordo com os produtos recebidos, valores, prazos e condições aqui estabelecidas.");
    const body = parts.join(" ");
    const pix = settings.pixKey ? `CHAVE PIX: ${settings.pixKey}${settings.legalName ? `  ·  ${settings.legalName.toUpperCase()}` : ""}` : "";
    const h = 10 + hOf(body, W - 28, 7) + (pix ? 8 + hOf(pix, W - 28, 7.5, FB) : 0) + 10;
    section("Termo de responsabilidade e pagamento", h + 20 + 76);
    card(M, y, W, h, pb ? "#FFFFFF" : "#FFFAF6", C.softLine);
    const ty = txt(body, M + 14, y + 10, { size: 7, color: "#333333", width: W - 28 });
    if (pix) txt(pix, M + 14, ty + 8, { font: FB, size: 7.5, color: C.accent, width: W - 28 });
    y += h + 28;

    ensure(56);
    const sw = (W - 40) / 2;
    hline(y, M, M + sw, "#222222", 0.8);
    hline(y, M + sw + 40, M + W, "#222222", 0.8);
    txt("Assinatura do Cliente / Responsável", M, y + 6, { width: sw, align: "center", size: 7, color: C.muted });
    txt("Nome: ______________________   CPF: ______________________", M, y + 17, { width: sw, align: "center", size: 6.8 });
    txt(`Assinatura do Entregador / Representante ${settings.tradeName}`, M + sw + 40, y + 6, { width: sw, align: "center", size: 7, color: C.muted });
    txt("Nome: ________________________________________", M + sw + 40, y + 17, { width: sw, align: "center", size: 6.8 });
    y += 34;
    txt("Entrega: ____ / ____ / ________  às  ____:____", M, y, { font: FB, size: 7 });
    y += 16;
  };

  const vias = copies === 2 ? ["Via do cliente", `Via da ${settings.tradeName}`] : [null];
  const starts: number[] = [];
  vias.forEach((via, i) => {
    if (i > 0) doc.addPage();
    starts.push(doc.bufferedPageRange().count - 1);
    drawHeader(via);
    drawClient();
    drawOps();
    drawProducts();
    drawFinance();
    drawTerms();
  });

  // Rodapé
  const total = doc.bufferedPageRange().count;
  for (let pi = 0; pi < total; pi++) {
    doc.switchToPage(pi);
    const k = starts.filter((s0) => s0 <= pi).length - 1;
    const first = starts[k];
    const last = (starts[k + 1] ?? total) - 1;
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const fy = PH - 32;
    hline(fy - 6, M, M + W, C.line, 0.5);
    txt(`${settings.tradeName}  ·  Documento gerado pelo sistema em ${formatDateTimeBR(new Date())}  ·  versão ${o.version}`, M, fy, { size: 6.5, color: C.muted, width: W * 0.6 });
    const via = vias[k];
    const pages = last > first ? `  ·  Página ${pi - first + 1} de ${last - first + 1}` : "";
    txt(`${docNumber}${via ? `  ·  ${via.toUpperCase()}` : ""}${pages}`, M + W * 0.4, fy, { size: 6.5, color: C.muted, width: W * 0.6, align: "right" });
    doc.page.margins.bottom = savedBottom;
  }

  doc.end();
  await done;
  return { bytes: Buffer.concat(chunks), filename: `${isDraft ? "orcamento" : "ordem-de-servico"}-${o.number}-v${o.version}${pb ? "-pb" : ""}.pdf`, text: written.join("\n") };
}
