import "server-only";
import PDFDocument from "pdfkit";
import { asc, eq } from "drizzle-orm";
import { formatDateBR } from "@/domain/dates";
import { formatBRL, formatPerLiter } from "@/domain/money";
import { formatTaxId } from "@/domain/tax-id";
import { ORDER_STATUS_LABEL, type OrderStatus } from "@/domain/labels";
import { boletoIdentification } from "@/domain/payments";
import { addressText, customerDisplayName, hasAddress, orderCode, orderPdfFilename, type DocAddress, type PdfVia } from "@/domain/order-document";
import { canAny, type Ctx } from "../context";
import { withUser } from "../db/client";
import { customers, orderEquipment, orderItems, orderServices, orders, products, sellers, technicalServices, equipment as equipmentT } from "../db/schema";
import { ForbiddenError, NotFoundError } from "../errors";
import { loadSettings } from "../services/common";
import { orderFinance } from "../services/ledger";
import type { OrderTotalsSummary } from "../services/orders";
import { audit } from "../audit";

const METHOD: Record<string, string> = { pix: "PIX", cash: "Dinheiro", debit: "Débito", credit: "Crédito", boleto: "Boleto", transfer: "Transferência" };

/** Opções de impressão: cor ("laranja" econômico = laranja só em detalhes; "pb" = preto e branco) e vias. */
export type PdfColor = "laranja" | "pb";
export type PdfViaChoice = "ambas" | PdfVia;
export interface OrderPdfOptions {
  color?: PdfColor;
  via?: PdfViaChoice;
  /** Compatibilidade: 1 via = Via do Cliente. */
  copies?: 1 | 2;
}

export function parsePdfOptions(params: URLSearchParams): { color: PdfColor; via: PdfViaChoice } {
  const v = params.get("vias");
  const via: PdfViaChoice = v === "cliente" || v === "1" ? "cliente" : v === "jk" ? "jk" : "ambas";
  return { color: params.get("cor") === "pb" ? "pb" : "laranja", via };
}

export interface OrderPdf {
  bytes: Buffer;
  filename: string;
  /** Texto escrito no documento (para verificação automatizada). */
  text: string;
  /** Páginas geradas. */
  pages: number;
}

/**
 * Ordem de Serviço / Orçamento do pedido em A4. Autorização: orders.export/orders.view, ou
 * logística atribuída ao pedido (escopo garantido por RLS; recebimentos ocultos). Nunca inclui
 * observações internas, custos, margem, valor patrimonial nem dados pessoais da equipe.
 * O mesmo documento atende a prévia (inline), o download e a impressão.
 */
export async function renderOrderPdf(ctx: Ctx, orderId: string, opts: OrderPdfOptions = {}): Promise<OrderPdf> {
  const color: PdfColor = opts.color ?? "laranja";
  const viaChoice: PdfViaChoice = opts.via ?? (opts.copies === 1 ? "cliente" : "ambas");
  if (!canAny(ctx, ["orders.view", "orders.export", "orders.view_assigned"])) throw new ForbiddenError();
  // Leitura sob RLS: fora do escopo o pedido "não existe"; valores recebidos só para quem vê finanças.
  const showReceived = canAny(ctx, ["orders.view", "finance.view"]);
  const data = await withUser(ctx.user.id, async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
    if (!o) throw new NotFoundError("Pedido não encontrado ou fora do seu escopo");
    const [live] = await tx.select().from(customers).where(eq(customers.id, o.customerId));
    // Pedido confirmado: usa o retrato da confirmação (o documento histórico não muda com o cadastro).
    const snap = o.customerSnapshot;
    const cust = snap
      ? { name: snap.name, legalName: snap.legalName, document: snap.document, phone: snap.phone, email: snap.email, address: snap.address as DocAddress }
      : live
        ? { name: live.name, legalName: live.legalName, document: live.document, phone: live.phone, email: live.email, address: live.address as DocAddress }
        : null;
    const registered: DocAddress | null = hasAddress(cust?.address) ? cust!.address : hasAddress(live?.registeredAddress as DocAddress) ? (live!.registeredAddress as DocAddress) : null;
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
    await audit(tx, ctx, { action: "order.pdf", entity: "order", entityId: orderId, data: { version: o.version, via: viaChoice } });
    // Vendedor que indicou o cliente (cadastro atual; opcional).
    const [seller] = live?.sellerId ? await tx.select({ name: sellers.name }).from(sellers).where(eq(sellers.id, live.sellerId)) : [];
    return { o, cust, registered, paymentTerms: live?.paymentTerms ?? "", sellerName: seller?.name ?? "", items, svcs, eqs, settings, fin };
  });

  const { o, cust, registered, paymentTerms, sellerName, items, svcs, eqs, settings, fin } = data;
  const totals = (o.totals ?? {}) as Partial<OrderTotalsSummary>;
  const isDraft = o.status === "draft";
  const code = orderCode(o.number, o.orderDate, isDraft);
  const customerName = customerDisplayName(cust);
  const pb = color === "pb";

  const doc = new PDFDocument({
    size: "A4",
    margin: 36,
    bufferPages: true,
    info: { Title: `${isDraft ? "Orçamento" : "Ordem de serviço"} ${code} — ${customerName}`, Author: settings.tradeName, Creator: "DISK CHOPP" },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve) => doc.on("end", () => resolve()));
  const written: string[] = [];

  // ── Grade: A4 (595 × 842 pt), margens de 36 pt (12,7 mm), rodapé dentro da área imprimível.
  const M = 36;
  const PW = doc.page.width;
  const PH = doc.page.height;
  const W = PW - 2 * M;
  const BOTTOM = PH - M; // limite do conteúdo (mesma margem de impressão; sem rodapé)
  // Paleta: fundo branco; laranja só no traço do cabeçalho, na linha da tabela e no destaque do saldo.
  const C = pb
    ? { accent: "#000000", ink: "#111111", muted: "#555555", faint: "#7A7A7A", rule: "#BDBDBD", hair: "#DDDDDD", tint: "#EFEFEF" }
    : { accent: "#C2570F", ink: "#1C1C1C", muted: "#5A5A5A", faint: "#7E7E7E", rule: "#CFCFCF", hair: "#E4E4E4", tint: "#FFF1E6" };
  const F = "Helvetica";
  const FB = "Helvetica-Bold";
  type Align = "left" | "right" | "center";
  type TxtOpts = { width?: number; align?: Align; font?: string; size?: number; color?: string; spacing?: number };

  const txt = (s: string, x: number, y0: number, o2: TxtOpts = {}) => {
    written.push(s);
    doc.font(o2.font ?? F).fontSize(o2.size ?? 8.5).fillColor(o2.color ?? C.ink);
    doc.text(s, x, y0, { width: o2.width, align: o2.align ?? "left", lineGap: 1, characterSpacing: o2.spacing ?? 0 });
    return doc.y;
  };
  const hOf = (s: string, width: number, size = 8.5, font = F) => {
    doc.font(font).fontSize(size);
    return doc.heightOfString(s, { width, lineGap: 1 });
  };
  const hline = (y0: number, x0: number, x1: number, c: string, w = 0.5) => doc.moveTo(x0, y0).lineTo(x1, y0).lineWidth(w).strokeColor(c).stroke();
  const label = (s: string, x: number, y0: number, w: number, c = C.faint) => txt(s.toUpperCase(), x, y0, { font: FB, size: 6.2, color: c, width: w, spacing: 0.3 });

  let y = M;
  let viaLabel = "";
  /** Cabeçalho mínimo de continuação (só em pedidos que excedem uma folha). */
  const contHeader = () => {
    y = M;
    txt(`${code} · ${customerName}`, M, y, { font: FB, size: 8, width: W * 0.7 });
    txt(`${viaLabel} · continuação`, M + W * 0.5, y, { size: 7, color: C.faint, width: W * 0.5, align: "right" });
    y += 12;
    hline(y, M, M + W, C.rule);
    y += 8;
  };
  const ensure = (h: number, onNewPage?: () => void) => {
    if (y + h <= BOTTOM) return false;
    doc.addPage();
    contHeader();
    onNewPage?.();
    return true;
  };
  const heading = (t: string, need = 40, c = C.muted) => {
    ensure(need);
    txt(t.toUpperCase(), M, y, { font: FB, size: 7.3, color: c, spacing: 0.5 });
    y += 10;
    hline(y, M, M + W, C.hair);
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

  // ── 1. Cabeçalho: logo e dados comerciais à esquerda; título, código e via à direita.
  const drawHeader = () => {
    y = M;
    const rw = 220;
    const rx = M + W - rw;
    // Identificação da via: discreta, no canto superior direito.
    doc.font(FB).fontSize(6.5);
    const vw = doc.widthOfString(viaLabel.toUpperCase(), { characterSpacing: 0.5 }) + 16;
    const title = isDraft ? "ORÇAMENTO" : "ORDEM DE SERVIÇO";
    doc.font(FB).fontSize(12.5);
    const px = M + W - doc.widthOfString(title) - vw - 8;
    doc.roundedRect(px, y + 1, vw, 12, 6).lineWidth(0.6).strokeColor(C.rule).stroke();
    txt(viaLabel.toUpperCase(), px, y + 4, { width: vw, align: "center", font: FB, size: 6.5, color: C.muted, spacing: 0.5 });

    txt(title, rx, y, { width: rw, align: "right", font: FB, size: 12.5 });
    txt(isDraft ? "Proposta de fornecimento" : "Comodato e fornecimento", rx, y + 15, { width: rw, align: "right", size: 7.3, color: C.muted });
    txt(code, rx, y + 26, { width: rw, align: "right", font: FB, size: 14, color: C.accent });
    txt(`Pedido ${formatDateBR(o.orderDate)}  ·  Emitida ${formatDateBR(new Date().toISOString().slice(0, 10))}  ·  ${statusLabel}`, rx, y + 44, {
      width: rw,
      align: "right",
      size: 6.8,
      color: o.status === "cancelled" ? "#B3261E" : C.muted,
    });

    let drew = false;
    if (logo) {
      try {
        doc.image(logo, M, y, { fit: [46, 46] });
        drew = true;
      } catch {
        drew = false;
      }
    }
    if (!drew) {
      doc.rect(M, y, 46, 46).fill("#111111");
      txt("JK", M, y + 15, { width: 46, align: "center", font: FB, size: 15, color: pb ? "#FFFFFF" : "#E2B33C" });
    }
    const tx = M + 56;
    const tw = W - rw - 64;
    let ty = txt(settings.tradeName, tx, y + 1, { font: FB, size: 13, width: tw });
    const l1 = [settings.document ? `CNPJ ${formatTaxId(settings.document)}` : "", settings.phone ? `Tel. ${settings.phone}` : ""].filter(Boolean).join("  ·  ");
    const l2 = settings.email ?? "";
    const l3 = [settings.address, [settings.city, settings.state].filter(Boolean).join("/")].filter(Boolean).join(" — ");
    for (const l of [l1, l2, l3]) if (l) ty = txt(l, tx, ty + 1, { size: 7, color: C.muted, width: tw });
    y = Math.max(ty, y + 53) + 5;
    hline(y, M, M + W, C.accent, 1.2); // detalhe laranja 1/3
    y += 10;
  };

  // ── 2. Dados do cliente (bloco aberto). Endereço do cliente só quando o pedido não tem endereço de entrega.
  const delivery: DocAddress | null = hasAddress(o.deliveryAddress as DocAddress) ? (o.deliveryAddress as DocAddress) : null;
  const showRegistered = Boolean(registered && !delivery);
  const docDigits = (cust?.document ?? "").replace(/\D/g, "");
  const drawClient = () => {
    heading("Dados do cliente", 60);
    const legal = cust?.legalName && cust.legalName.trim() && cust.legalName.trim().toUpperCase() !== customerName.trim().toUpperCase() ? cust.legalName.trim() : "";
    const c1 = W * 0.42;
    const c2 = W * 0.22;
    const c3 = W - c1 - c2;
    const top = y;
    label("Nome / razão social", M, top, c1);
    let ly = txt(customerName.toUpperCase(), M, top + 8, { font: FB, size: 10, width: c1 - 10 });
    if (legal) ly = txt(legal, M, ly, { size: 7.3, color: C.muted, width: c1 - 10 });
    label(docDigits.length > 11 ? "CNPJ" : docDigits ? "CPF" : "CPF / CNPJ", M + c1, top, c2);
    txt(cust?.document ? formatTaxId(cust.document) : "—", M + c1, top + 9, { font: FB, size: 8.5, width: c2 - 8 });
    label("Telefone / e-mail", M + c1 + c2, top, c3);
    const contact = [cust?.phone, cust?.email].filter(Boolean).join("  ·  ") || "—";
    const ry = txt(contact, M + c1 + c2, top + 9, { size: 8, width: c3 });
    y = Math.max(ly, ry) + 5;
    if (sellerName) {
      label("Vendedor", M, y, W);
      y = txt(sellerName, M, y + 8, { font: FB, size: 8.5, width: W }) + 5;
    }
    if (showRegistered && registered) {
      label("Endereço do cliente", M, y, W);
      y = txt(addressText(registered), M, y + 8, { size: 8, width: W }) + 5;
    }
    y += 4;
  };

  // ── 3. Local de entrega: bloco único em destaque (barra lateral), acima dos itens.
  const drawDelivery = () => {
    const facts: [string, string][] = [];
    const deliveryWhen = o.deliveryDate
      ? `${formatDateBR(o.deliveryDate)}${o.deliveryWindowStart ? ` · ${hhmm(o.deliveryWindowStart)}${o.deliveryWindowEnd ? `–${hhmm(o.deliveryWindowEnd)}` : ""}` : ""}`
      : "A combinar";
    facts.push(["Entrega prevista", deliveryWhen]);
    if (o.eventDate) facts.push(["Evento", `${formatDateBR(o.eventDate)}${o.eventStart ? ` · ${hhmm(o.eventStart)}${o.eventEnd ? `–${hhmm(o.eventEnd)}` : ""}` : ""}`]);
    facts.push(["Recolha prevista", o.pickupDate ? `${formatDateBR(o.pickupDate)}${o.pickupTime ? ` · ${hhmm(o.pickupTime)}` : ""}` : "Não se aplica"]);
    const contact = [o.onsiteContactName, o.onsiteContactPhone].filter(Boolean).join(" · ");
    facts.push(["Contato no local", contact || (cust?.phone ? `${cust.phone} (cliente)` : "—")]);
    // Local do evento e endereço de entrega são a mesma coisa: um endereço só.
    // Pedidos antigos sem endereço estruturado usam o texto do local, se houver.
    const legacy = (o.eventLocation ?? "").trim();
    const addr = delivery ? addressText(delivery) : legacy || "Endereço de entrega a confirmar";
    const inner = W - 14;
    const fw = inner / facts.length;
    const factsH = Math.max(...facts.map(([, v]) => hOf(v, fw - 8, 8, FB))) + 9;
    const h = 9 + hOf(addr, inner, 11, FB) + 6 + factsH + 2;
    ensure(h + 14);
    const top = y;
    doc.rect(M, top, 2.5, h).fill(C.accent);
    txt(o.eventDate ? "LOCAL DE ENTREGA / EVENTO" : "LOCAL DE ENTREGA", M + 14, top, { font: FB, size: 7.3, color: C.accent, spacing: 0.5 });
    let ly = top + 10;
    ly = txt(addr, M + 14, ly, { font: FB, size: 11, width: inner, color: delivery || legacy ? C.ink : C.accent }) + 5;
    facts.forEach(([k, v], i) => {
      const x = M + 14 + i * fw;
      label(k, x, ly, fw - 8);
      txt(v, x, ly + 8, { font: FB, size: 8, width: fw - 8 });
    });
    y = top + h + 12;
  };

  // ── 4. Itens: tabela com divisórias finas; valores à direita.
  type Line = { title: string; sub: string; note?: string; qty: string; unit: string; total: string };
  const cw = { qty: 78, unit: 72, total: 80 };
  const cDesc = W - cw.qty - cw.unit - cw.total;
  const xQty = M + cDesc;
  const xUnit = xQty + cw.qty;
  const xTot = xUnit + cw.unit;
  const tableHead = () => {
    txt("PRODUTO / DESCRIÇÃO", M, y, { font: FB, size: 6.3, color: C.muted, width: cDesc, spacing: 0.3 });
    txt("QTD / UNIDADE", xQty, y, { font: FB, size: 6.3, color: C.muted, width: cw.qty, spacing: 0.3 });
    txt("UNITÁRIO", xUnit, y, { font: FB, size: 6.3, color: C.muted, width: cw.unit, align: "right", spacing: 0.3 });
    txt("TOTAL", xTot, y, { font: FB, size: 6.3, color: C.muted, width: cw.total, align: "right", spacing: 0.3 });
    y += 10;
    hline(y, M, M + W, C.accent, 0.9); // detalhe laranja 2/3
    y += 1;
  };
  const rowH = (l: Line) => 5 + hOf(l.title, cDesc - 10, 8.5, FB) + hOf(l.sub, cDesc - 10, 7) + (l.note ? hOf(l.note, cDesc - 10, 6.8) : 0) + 5;
  let headDone = false;
  const group = (name: string | null, lines: Line[], subtotal?: [string, number]) => {
    if (!lines.length) return;
    if (!headDone) {
      heading("Itens do pedido", 10 + 11 + rowH(lines[0]) + 20);
      tableHead();
      headDone = true;
    }
    if (name) {
      if (ensure(14 + rowH(lines[0]), tableHead)) {
        /* cabeçalho já redesenhado */
      }
      txt(name.toUpperCase(), M, y + 4, { font: FB, size: 6.5, color: C.faint, spacing: 0.4 });
      y += 13;
    }
    lines.forEach((l) => {
      const h = rowH(l);
      ensure(h, tableHead);
      let ty = txt(l.title, M, y + 5, { font: FB, size: 8.5, width: cDesc - 10 });
      ty = txt(l.sub, M, ty, { size: 7, color: C.muted, width: cDesc - 10 });
      if (l.note) txt(l.note, M, ty, { size: 6.8, color: C.muted, width: cDesc - 10 });
      txt(l.qty, xQty, y + 6, { size: 8, width: cw.qty - 4 });
      txt(l.unit, xUnit, y + 6, { size: 8, width: cw.unit, align: "right" });
      txt(l.total, xTot, y + 6, { font: FB, size: 8.5, width: cw.total, align: "right" });
      y += h;
      hline(y, M, M + W, C.hair);
    });
    if (subtotal) {
      ensure(16);
      txt(subtotal[0], M, y + 5, { font: FB, size: 7.5, color: C.muted, width: W - cw.total - 10, align: "right" });
      txt(formatBRL(subtotal[1]), xTot, y + 4.5, { font: FB, size: 8.5, width: cw.total, align: "right" });
      y += 17;
    }
  };

  const productLine = (x: (typeof items)[number], note?: string): Line => {
    const { i, brand, name, beerType } = x;
    const bonus = i.modality === "bonus";
    const lineTotal = bonus ? 0 : i.modality === "consignment" ? i.barrelCents * i.quantity : i.lineCents;
    return {
      title: name.toUpperCase(),
      sub: `${beerType} · ${i.liters} L/barril · ${brand}${bonus ? "" : ` · ${formatPerLiter(i.pricePerLiterE4)}`}`,
      note,
      qty: `${i.quantity} ${i.quantity === 1 ? "barril" : "barris"} · ${i.liters} L`,
      unit: formatBRL(bonus ? 0 : i.barrelCents),
      total: formatBRL(lineTotal),
    };
  };
  const sale = items.filter((x) => x.i.modality === "sale");
  const cons = items.filter((x) => x.i.modality === "consignment");
  const bonus = items.filter((x) => x.i.modality === "bonus");
  const onlySale = !cons.length && !bonus.length && !svcs.length && !eqs.length;
  const consPotential = cons.reduce((a, x) => a + x.i.barrelCents * x.i.quantity, 0);

  const drawItems = () => {
    headDone = false; // cada via tem o seu título "Itens do pedido"
    group(onlySale ? null : "Venda", sale.map((x) => productLine(x)), sale.length ? ["Subtotal dos produtos vendidos", sale.reduce((a, x) => a + x.i.lineCents, 0)] : undefined);
    group("Consignação — cobrada conforme o consumo apurado no recolhimento", cons.map((x) => productLine(x)), cons.length ? ["Consignação estimada (não incluída no total)", consPotential] : undefined);
    group("Bonificação — sem cobrança", bonus.map((x) => productLine(x)));
    group(
      "Serviços técnicos",
      svcs.map(({ s, name }) => ({
        title: name.toUpperCase(),
        sub: s.description || (s.charged ? "Serviço" : "Serviço sem cobrança"),
        qty: `${s.quantity} un.`,
        unit: s.charged ? formatBRL(s.unitCents) : "R$ 0,00",
        total: s.charged ? formatBRL(s.unitCents * s.quantity) : "R$ 0,00",
      })),
    );
    group(
      "Equipamentos em comodato",
      eqs.map((e) => ({
        title: e.name.toUpperCase(),
        sub: `Código ${e.code} · ${e.mode === "fixed" ? "Fixo no cliente" : "Temporário — retorna no recolhimento"}`,
        qty: "1 un.",
        unit: "—",
        total: "Comodato",
      })),
    );
    if (!headDone) {
      heading("Itens do pedido", 30);
      txt("Nenhum item lançado.", M, y, { size: 8, color: C.muted });
      y += 14;
    }
    y += 8;
  };

  // ── 5. Resumo financeiro compacto: pagamento à esquerda, totais à direita.
  type PlanEntry = { method: string; amountCents: number; installments?: number; credit?: { totalCustomerCents: number; interestCents: number }; boleto?: { dueDate?: string; code?: string; idCode?: string; days?: number; feeCents?: number } };
  const plan = (o.paymentPlan ?? []) as PlanEntry[];
  const due = totals.dueTotalCents ?? 0;
  const paid = fin?.paidCents ?? 0;
  const toCharge = fin ? fin.dueCents : due;
  const open = fin ? Math.max(0, fin.openCents) : due;
  const finStatus = isDraft ? "Orçamento — aguardando confirmação" : o.status === "cancelled" ? "Pedido cancelado" : toCharge > 0 && paid >= toCharge ? "Pago" : paid > 0 ? "Pago parcialmente" : "Aguardando pagamento";

  const payBlocks: { main: string; sub: string[] }[] = plan.map((p) => {
    const amount = plan.length > 1 ? ` · ${formatBRL(p.amountCents)}` : "";
    if (p.method === "boleto") {
      const idt = boletoIdentification(p.boleto);
      // Cada linha "Rótulo|valor": rótulo discreto, valor em negrito.
      const sub: string[] = [];
      if (idt.idCode) sub.push(`Código do boleto|${idt.idCode}`);
      if (typeof p.boleto?.days === "number") sub.push(`Prazo|${p.boleto.days} ${p.boleto.days === 1 ? "dia" : "dias"} corridos`);
      if (p.boleto?.dueDate) sub.push(`Vencimento|${formatDateBR(p.boleto.dueDate)}`);
      if (p.boleto?.feeCents) sub.push(`Taxa do boleto|${formatBRL(p.boleto.feeCents)} (já incluída no total)`);
      if (idt.typeableLine) sub.push(`Linha digitável|${idt.typeableLine}`);
      return { main: `Boleto${amount}`, sub };
    }
    if (p.method === "credit") {
      return { main: `Crédito em ${p.installments ?? 1}x${amount}`, sub: p.credit?.interestCents ? [`Total com juros ${formatBRL(p.credit.totalCustomerCents)}`] : [] };
    }
    return { main: `${METHOD[p.method] ?? p.method}${amount}`, sub: [] };
  });
  if (!payBlocks.length) payBlocks.push({ main: "A combinar", sub: [] });

  type TotRow = { k: string; v: string; kind?: "total" | "saldo" | "muted" | "recv" };
  const totRows: TotRow[] = [];
  const additions = ((o.additions ?? []) as { label: string; amountCents: number }[]).filter((a) => a.amountCents);
  const hasExtras = Boolean(totals.servicesTotalCents || totals.deliveryFeeCents || totals.additionsTotalCents || totals.discountCents);
  totRows.push({ k: "Subtotal dos produtos", v: formatBRL(totals.salesSubtotalCents ?? 0) });
  if (totals.servicesTotalCents) totRows.push({ k: "Serviços técnicos", v: `+ ${formatBRL(totals.servicesTotalCents)}` });
  if (totals.deliveryFeeCents) totRows.push({ k: "Taxa de entrega", v: `+ ${formatBRL(totals.deliveryFeeCents)}` });
  if (additions.length) for (const a of additions) totRows.push({ k: a.label?.trim() || "Acréscimo sem descrição", v: `+ ${formatBRL(a.amountCents)}` });
  else if (totals.additionsTotalCents) totRows.push({ k: "Acréscimo sem descrição", v: `+ ${formatBRL(totals.additionsTotalCents)}` });
  if (totals.discountCents) totRows.push({ k: "Desconto", v: `− ${formatBRL(totals.discountCents)}` });
  if (fin && fin.dueCents > due) totRows.push({ k: "Consignado consumido / outras cobranças", v: `+ ${formatBRL(fin.dueCents - due)}` });
  totRows.push({ k: isDraft ? "Total do orçamento" : "Total a cobrar", v: formatBRL(toCharge), kind: "total" });
  const showPaid = showReceived && !isDraft;
  if (showPaid) {
    totRows.push({ k: "Valor recebido", v: formatBRL(paid), kind: "recv" });
    totRows.push({ k: "Saldo a pagar", v: formatBRL(open), kind: "saldo" });
  }
  if (consPotential && !fin) totRows.push({ k: "Consignação pendente (estimada)", v: formatBRL(consPotential), kind: "muted" });
  else if (cons.length && fin) totRows.push({ k: "Consignação a apurar no recolhimento", v: "conforme consumo", kind: "muted" });
  void hasExtras;

  const drawFinance = () => {
    const lw = W * 0.46;
    const rw = W * 0.46;
    const rx = M + W - rw;
    const rowsH = totRows.reduce((a, r) => a + (r.kind === "saldo" ? 22 : r.kind === "total" ? 16 : 12.5), 0) + 4;
    const leftH = 10 + payBlocks.reduce((a, b) => a + hOf(b.main, lw, 8.5, FB) + b.sub.reduce((s0, x) => s0 + hOf(x, lw, 8), 0) + 3, 0) + 22;
    heading("Resumo financeiro", Math.max(rowsH, leftH) + 18);
    const top = y;
    // Esquerda: forma de pagamento e situação
    label("Forma de pagamento", M, top, lw);
    let ly = top + 9;
    for (const b of payBlocks) {
      ly = txt(b.main, M, ly, { font: FB, size: 8.5, width: lw });
      for (const s0 of b.sub) {
        const cut = s0.indexOf("|");
        const k = cut >= 0 ? s0.slice(0, cut) : s0.split(" ")[0];
        const v = cut >= 0 ? s0.slice(cut + 1) : s0.slice(k.length + 1);
        written.push(`${k} ${v}`);
        doc.font(F).fontSize(8).fillColor(C.muted).text(`${k} `, M, ly, { width: lw, continued: true, lineGap: 1 });
        doc.font(FB).fillColor(C.ink).text(v, { lineGap: 1 });
        ly = doc.y;
      }
      ly += 3;
    }
    label("Status financeiro", M, ly + 2, lw);
    ly = txt(finStatus, M, ly + 11, { font: FB, size: 8.5, width: lw });

    // Direita: composição e totais, valores alinhados à direita
    let ry = top;
    for (const r of totRows) {
      if (r.kind === "total") {
        hline(ry + 1, rx, rx + rw, C.rule, 0.6);
        txt(r.k, rx, ry + 4, { font: FB, size: 9, width: rw * 0.6 });
        txt(r.v, rx + rw * 0.4, ry + 3.5, { font: FB, size: 10, width: rw * 0.6, align: "right" });
        ry += 16;
      } else if (r.kind === "saldo") {
        doc.roundedRect(rx - 4, ry + 1, rw + 8, 17, 3).fill(C.tint); // detalhe laranja 3/3
        if (pb) doc.roundedRect(rx - 4, ry + 1, rw + 8, 17, 3).lineWidth(0.8).strokeColor("#000000").stroke();
        txt(r.k.toUpperCase(), rx + 2, ry + 6, { font: FB, size: 8, color: C.accent, width: rw * 0.6, spacing: 0.3 });
        txt(r.v, rx + rw * 0.4, ry + 4.5, { font: FB, size: 11.5, color: C.accent, width: rw * 0.6 - 2, align: "right" });
        ry += 22;
      } else {
        const c = r.kind === "muted" ? C.faint : C.ink;
        txt(r.k, rx, ry, { size: 8, color: r.kind === "recv" ? C.ink : r.kind === "muted" ? C.faint : C.muted, width: rw * 0.64 });
        txt(r.v, rx + rw * 0.4, ry, { size: 8, color: c, width: rw * 0.6, align: "right" });
        ry += 12.5;
      }
    }
    y = Math.max(ly, ry) + 10;
  };

  // ── 6. Observações de entrega (texto aberto, quando houver).
  const drawNotes = () => {
    if (!o.deliveryNotes?.trim()) return;
    heading("Observações de entrega", hOf(o.deliveryNotes, W, 8) + 20);
    y = txt(o.deliveryNotes.trim(), M, y, { size: 8, width: W }) + 10;
  };

  // ── 7. Fechamento: termo + assinaturas lado a lado + data/hora efetivas da entrega. Reservado no pé da folha.
  const termParts = [
    "Esta Ordem formaliza o fornecimento dos produtos e serviços descritos, obrigando o CLIENTE ao pagamento dos valores e condições acordadas. O CLIENTE declara receber os produtos conforme descritos e que a conferência foi realizada no ato da entrega. Qualquer divergência deverá ser comunicada imediatamente ao entregador responsável. O pagamento segue a condição registrada no pedido. Na ausência de condição específica, o prazo será de 7 (sete) dias corridos a partir da entrega. Em casos de boleto, tolerância de 3 (três) dias corridos após o vencimento.",
  ];
  if (cons.length) termParts.push("Os produtos em consignação serão cobrados conforme o consumo apurado no recolhimento; os não consumidos devem ser devolvidos lacrados.");
  if (eqs.length) termParts.push("Os equipamentos cedidos em comodato permanecem propriedade da JK CHOPP e devem ser devolvidos nas mesmas condições em que foram entregues.");
  if (paymentTerms.trim()) termParts.push(`Condição combinada com o cliente: ${paymentTerms.trim()}.`);
  termParts.push("Ao assinar, o CLIENTE declara estar ciente e de acordo com os produtos recebidos, valores, prazos e condições aqui estabelecidas.");
  const termText = termParts.join(" ");
  const liabilityLabel = "TERMO DE RESPONSABILIDADE: ";
  const liabilityText =
    "O cliente assume a responsabilidade pela guarda, conservação e correta utilização dos equipamentos fornecidos pela JK CHOPP durante todo o período em que estiverem sob sua posse, comprometendo-se a arcar integralmente com os custos de reparo ou reposição em caso de quebra, queima, perda, extravio ou quaisquer danos decorrentes de mau uso, negligência ou utilização inadequada, ressalvados os defeitos próprios dos equipamentos e o desgaste natural.";
  /** Equipamentos inclusos: o padrão do evento não é cobrado; o que passar disso é cobrado. */
  const showEquipmentRule = o.customerKind === "event" || eqs.length > 0;
  const equipLabel = "EQUIPAMENTOS: ";
  const equipText =
    "Os equipamentos essenciais não são cobrados. Por padrão, acompanham o pedido 1 (uma) chopeira, 1 (um) cilindro de CO2, 1 (uma) pingadeira e os barris. Chopeiras ou cilindros adicionais serão cobrados. A quantidade de equipamentos varia conforme o evento e o que foi combinado com o cliente.";
  const paragraphs: [string, string][] = [[liabilityLabel, liabilityText], ...(showEquipmentRule ? ([[equipLabel, equipText]] as [string, string][]) : [])];
  /** Termo de responsabilidade e regra de equipamentos: parágrafos próprios, com o título em negrito. */
  const drawLiability = (y0: number) => {
    let yy = y0;
    paragraphs.forEach(([lab, text], i) => {
      written.push(lab + text);
      doc.font(FB).fontSize(7.2).fillColor("#2A2A2A");
      doc.text(lab, M, yy + (i ? 3 : 0), { width: W, align: "justify", lineGap: 1, continued: true });
      doc.font(F).text(text, { width: W, align: "justify", lineGap: 1 });
      yy = doc.y;
    });
    return yy;
  };
  const pixLine = settings.pixKey ? `CHAVE PIX: ${settings.pixKey}${settings.legalName ? `  ·  ${settings.legalName.toUpperCase()}` : ""}` : "";
  const SIGN_SPACE = 30; // espaço livre para assinar à mão
  const closingHeight = () => 10 + 5 + hOf(termText, W, 7.2) + 3 + paragraphs.reduce((a, [lab, text]) => a + 3 + hOf(lab + text, W, 7.2, FB), 0) + (pixLine ? 4 + hOf(pixLine, W, 7.5, FB) : 0) + SIGN_SPACE + 30 + 16;
  const drawClosing = () => {
    const h = closingHeight();
    if (y + h > BOTTOM) {
      doc.addPage();
      contHeader();
    }
    else y += 4; // espaçamento curto e uniforme após o resumo / observações
    txt("TERMO DE RESPONSABILIDADE E PAGAMENTO", M, y, { font: FB, size: 7.3, color: C.muted, spacing: 0.5 });
    y += 10;
    hline(y, M, M + W, C.hair);
    y += 5;
    y = txt(termText, M, y, { size: 7.2, color: "#2A2A2A", width: W, align: "justify" as Align });
    y = drawLiability(y + 3);
    if (pixLine) y = txt(pixLine, M, y + 4, { font: FB, size: 7.5, color: C.accent, width: W });
    y += SIGN_SPACE;
    const sw = (W - 36) / 2;
    hline(y, M, M + sw, "#222222", 0.8);
    hline(y, M + sw + 36, M + W, "#222222", 0.8);
    txt("Assinatura do Cliente / Responsável", M, y + 4, { width: sw, align: "center", size: 7, color: C.muted });
    txt("Nome: ________________________   CPF: __________________", M, y + 15, { width: sw, align: "center", size: 7 });
    txt(`Assinatura do Entregador / Representante ${settings.tradeName}`, M + sw + 36, y + 4, { width: sw, align: "center", size: 7, color: C.muted });
    txt("Nome: ______________________________________", M + sw + 36, y + 15, { width: sw, align: "center", size: 7 });
    y += 30;
    txt("Entrega realizada em: ____ / ____ / ________   às   ____ : ____", M, y + 2, { font: FB, size: 7.5 });
    y += 16;
  };

  const vias: PdfVia[] = viaChoice === "ambas" ? ["cliente", "jk"] : [viaChoice];
  const viaName = (v: PdfVia) => (v === "cliente" ? "Via do Cliente" : `Via da ${settings.tradeName}`);
  vias.forEach((v, i) => {
    if (i > 0) doc.addPage();
    viaLabel = viaName(v);
    drawHeader();
    drawClient();
    drawDelivery();
    drawItems();
    drawFinance();
    drawNotes();
    drawClosing();
  });

  // Sem rodapé: código e via ficam no cabeçalho; depois das assinaturas, só papel em branco.
  const total = doc.bufferedPageRange().count;

  doc.end();
  await done;
  const filename = orderPdfFilename({ code, draft: isDraft, customerName, via: viaChoice === "ambas" ? null : viaChoice });
  return { bytes: Buffer.concat(chunks), filename, text: written.join("\n"), pages: total };
}
