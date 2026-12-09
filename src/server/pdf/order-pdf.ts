import "server-only";
import PDFDocument from "pdfkit";
import { asc, eq } from "drizzle-orm";
import { formatDateBR, formatDateTimeBR } from "@/domain/dates";
import { formatBRL, formatPerLiter } from "@/domain/money";
import { formatTaxId } from "@/domain/tax-id";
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
  const doc = new PDFDocument({ size: "A4", margin: 40, info: { Title: `Pedido ${o.number} — ${settings.tradeName}`, Author: settings.tradeName, Creator: "DISK CHOPP" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve) => doc.on("end", () => resolve()));
  const written: string[] = [];
  const W = doc.page.width - 80;
  const amber = color === "pb" ? "#000000" : "#C94402";

  const t = (s: string, opts?: PDFKit.Mixins.TextOptions & { x?: number; y?: number }) => {
    written.push(s);
    if (opts?.x !== undefined || opts?.y !== undefined) doc.text(s, opts.x, opts.y, opts);
    else doc.text(s, opts);
  };
  const h = (s: string) => {
    doc.moveDown(0.6).font("Helvetica-Bold").fontSize(11).fillColor(amber);
    t(s.toUpperCase());
    doc.moveTo(40, doc.y + 1).lineTo(40 + W, doc.y + 1).strokeColor("#E5E7EB").stroke();
    doc.moveDown(0.3).font("Helvetica").fontSize(9.5).fillColor("#111827");
  };
  const kv = (k: string, v: string | null | undefined) => {
    if (!v) return;
    doc.font("Helvetica-Bold");
    written.push(k);
    doc.text(`${k}: `, { continued: true });
    doc.font("Helvetica");
    t(v);
  };

  /** Uma via completa do pedido (cada via começa em página nova). */
  const drawCopy = (via: string | null) => {
    if (via) {
      doc.font("Helvetica-Bold").fontSize(8).fillColor(amber);
      t(via.toUpperCase(), { x: 40, y: 24, width: W, align: "right", lineBreak: false });
    }
    // Cabeçalho com identidade JK CHOPP.
    let logoOk = false;
    if (settings.logoData?.startsWith("data:image/")) {
      try {
        const b64 = settings.logoData.split(",")[1] ?? "";
        doc.image(Buffer.from(b64, "base64"), 40, 36, { fit: [90, 50] });
        logoOk = true;
      } catch {
        logoOk = false;
      }
    }
    const hx = logoOk ? 140 : 40;
    doc.font("Helvetica-Bold").fontSize(18).fillColor(amber);
    t(settings.tradeName, { x: hx, y: 40 });
    doc.font("Helvetica").fontSize(8.5).fillColor("#374151");
    t([settings.legalName, settings.document ? `CNPJ ${formatTaxId(settings.document)}` : ""].filter(Boolean).join(" — "), { x: hx });
    t([settings.address, [settings.city, settings.state].filter(Boolean).join("/"), settings.phone, settings.email].filter(Boolean).join(" · "), { x: hx, width: W - (hx - 40) - 140 });
    doc.font("Helvetica-Bold").fontSize(13).fillColor("#111827");
    t(`PEDIDO Nº ${o.number}`, { x: 40, y: 40, width: W, align: "right" });
    doc.font("Helvetica").fontSize(8.5).fillColor("#374151");
    t(`Versão ${o.version} · Gerado em ${formatDateTimeBR(new Date())}`, { x: 40, width: W, align: "right" });
    if (o.status === "draft") t("ORÇAMENTO (rascunho — sujeito a alteração)", { x: 40, width: W, align: "right" });
    if (o.status === "cancelled") t("PEDIDO CANCELADO", { x: 40, width: W, align: "right" });
    doc.x = 40;
    doc.y = 100;

    h("Cliente");
    kv("Nome", cust?.name);
    if (cust?.legalName && cust.legalName !== cust.name) kv("Razão social", cust.legalName);
    kv("Documento", cust?.document ? formatTaxId(cust.document) : "");
    kv("Telefone", cust?.phone);
    kv("Data do pedido", formatDateBR(o.orderDate));

    const addr = addressLine(o.deliveryAddress as Address);
    if (o.eventDate || o.eventLocation || addr || o.deliveryDate) {
      h(o.eventDate ? "Evento e entrega" : "Entrega");
      if (o.eventDate) kv("Evento", `${formatDateBR(o.eventDate)}${o.eventStart ? ` das ${o.eventStart}` : ""}${o.eventEnd ? ` às ${o.eventEnd}` : ""}`);
      kv("Local", o.eventLocation);
      kv("Endereço", addr);
      if (o.deliveryDate) kv("Entrega", `${formatDateBR(o.deliveryDate)}${o.deliveryWindowStart ? ` entre ${o.deliveryWindowStart} e ${o.deliveryWindowEnd || "—"}` : ""}`);
      if (o.pickupDate) kv("Recolhimento", `${formatDateBR(o.pickupDate)}${o.pickupTime ? ` às ${o.pickupTime}` : ""}`);
      kv("Contato no local", [o.onsiteContactName, o.onsiteContactPhone].filter(Boolean).join(" — "));
    }

    h("Produtos");
    const cols = [40, 250, 320, 365, 445];
    doc.font("Helvetica-Bold").fontSize(8.5);
    ["Produto", "Modalidade", "Qtd.", "Preço", "Total"].forEach((c, i) => {
      written.push(c);
      doc.text(c, cols[i], doc.y, { width: i === 0 ? 205 : 75, align: i >= 2 ? "right" : "left", lineBreak: false });
    });
    doc.moveDown(1);
    doc.font("Helvetica").fontSize(9);
    for (const { i, brand, name } of items) {
      const y = doc.y;
      const label = `${brand} ${name} — barril ${i.liters} L`;
      const price = i.modality === "bonus" ? "R$ 0,00" : `${formatBRL(i.barrelCents)} (${formatPerLiter(i.pricePerLiterE4)})`;
      const total = i.modality === "bonus" ? "R$ 0,00" : i.modality === "consignment" ? `${formatBRL(i.barrelCents * i.quantity)}*` : formatBRL(i.lineCents);
      const cells = [label, MODALITY[i.modality] ?? i.modality, String(i.quantity), price, total];
      cells.forEach((c, k) => {
        written.push(c);
        doc.text(c, cols[k], y, { width: k === 0 ? 205 : k === 3 ? 75 : 70, align: k >= 2 ? "right" : "left" });
      });
      doc.y = Math.max(doc.y, y + 12);
      doc.x = 40;
    }
    if (items.some((x) => x.i.modality === "consignment")) {
      doc.fontSize(8).fillColor("#6B7280");
      t("* Consignado: valor potencial. É cobrado somente o que for consumido; barris devolvidos não são cobrados.", { x: 40, width: W });
      doc.fillColor("#111827").fontSize(9);
    }

    if (svcs.length) {
      h("Serviços técnicos");
      for (const { s, name } of svcs) t(`${name}${s.description ? ` — ${s.description}` : ""} · ${s.quantity}x · ${s.charged ? formatBRL(s.unitCents * s.quantity) : "sem cobrança"}`);
    }
    if (eqs.length) {
      h("Equipamentos");
      for (const e of eqs) t(`${e.code} — ${e.name} (${e.mode === "fixed" ? "fixo no cliente, em comodato" : "temporário"})`);
    }

    h("Valores");
    const line = (k: string, v: number | undefined | null, bold = false) => {
      if (v === undefined || v === null) return;
      doc.font(bold ? "Helvetica-Bold" : "Helvetica");
      const y = doc.y;
      written.push(k, formatBRL(v));
      doc.text(k, 40, y, { width: W - 120 });
      doc.text(formatBRL(v), 40 + W - 120, y, { width: 120, align: "right" });
      doc.x = 40;
    };
    line("Subtotal de vendas", totals.salesSubtotalCents);
    if (totals.servicesTotalCents) line("Serviços", totals.servicesTotalCents);
    if (totals.deliveryFeeCents) line("Taxa de entrega", totals.deliveryFeeCents);
    if (totals.additionsTotalCents) line("Acréscimos", totals.additionsTotalCents);
    if (totals.discountCents) line("Desconto", -totals.discountCents);
    line("Total devido (pedido)", totals.dueTotalCents, true);
    if (totals.consignedPotentialCents) line("Potencial consignado (não devido até o consumo)", totals.consignedPotentialCents);
    if (items.some((x) => x.i.modality === "bonus")) {
      written.push("Bonificação: R$ 0,00");
      doc.font("Helvetica").text("Bonificação: R$ 0,00 (sem cobrança)", 40);
    }
    if (fin) {
      line("Total cobrado até agora (inclui consumo de consignados)", fin.dueCents);
      line("Recebido", fin.paidCents);
      line("Saldo a pagar", Math.max(0, fin.openCents), true);
    }

    const plan = (o.paymentPlan ?? []) as { method: string; amountCents: number; installments?: number; credit?: { totalCustomerCents: number; interestCents: number }; boleto?: { dueDate?: string; code?: string } }[];
    if (plan.length || settings.pixKey) {
      h("Pagamento combinado");
      for (const p of plan) {
        let s = `${METHOD[p.method] ?? p.method}: ${formatBRL(p.amountCents)}`;
        if (p.method === "credit") s += ` em ${p.installments ?? 1}x${p.credit?.interestCents ? ` (total com juros ${formatBRL(p.credit.totalCustomerCents)})` : " sem juros"}`;
        if (p.method === "boleto" && p.boleto?.dueDate) s += ` · vencimento ${formatDateBR(p.boleto.dueDate)}`;
        t(s);
        if (p.method === "boleto" && p.boleto?.code) t(`Linha digitável: ${p.boleto.code}`);
      }
      if (settings.pixKey) kv("Chave PIX", settings.pixKey);
    }

    if (o.deliveryNotes) {
      h("Observações de entrega");
      t(o.deliveryNotes, { width: W });
    }

    doc.moveDown(2).fontSize(7.5).fillColor("#6B7280");
    t(`Documento gerado pelo DISK CHOPP · ${settings.tradeName} · Pedido ${o.number} · versão ${o.version}.`, { x: 40, width: W, align: "center" });
  };

  const vias = copies === 2 ? ["1ª via — JK CHOPP", "2ª via — Cliente"] : [null];
  vias.forEach((via, i) => {
    if (i > 0) doc.addPage();
    drawCopy(via);
  });
  doc.end();
  await done;
  return { bytes: Buffer.concat(chunks), filename: `pedido-${o.number}-v${o.version}${color === "pb" ? "-pb" : ""}.pdf`, text: written.join("\n") };
}
