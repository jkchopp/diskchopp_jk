"use server";

import { redirect } from "next/navigation";

import { requireAny, type Ctx } from "@/server/context";
import { ValidationError, type ActionResult } from "@/server/errors";
import type { CustomerKind, Modality } from "@/domain/pricing";
import { parseCents } from "@/domain/money";
import { checkAvailability } from "@/server/services/equipment";
import { customerOptions, findDuplicates, saveCustomer } from "@/server/services/customers";
import { quoteForForm } from "@/server/services/products";
import {
  cancelOrder,
  closeOrder,
  confirmOrder,
  deleteDraft,
  deleteOrder,
  deliverOrder,
  dispatchOrder,
  equipmentPeriod,
  recalculateOrder,
  saveOrder,
  simulateAvailability,
} from "@/server/services/orders";
import { markOrderOpen, markOrderPaid, registerPayment, reversePayment, settleCardReceivable } from "@/server/services/payments";
import { registerConsignmentEvent } from "@/server/services/consignment";
import { fd, run } from "../../_lib/action";

type Prev = ActionResult<unknown> | null;
const R = ["/pedidos", "/dashboard", "/estoque", "/financas", "/agenda"];

// ─────────── Formulário do pedido ───────────

export async function quoteAction(customerId: string, kind: CustomerKind, items: { variantId: string; modality: Modality }[]) {
  return run(async (ctx) => {
    requireAny(ctx, ["orders.create", "orders.edit"]);
    if (!customerId || !items.length) return [];
    const quotes = await quoteForForm(ctx, customerId, kind, items.slice(0, 100));
    return quotes.map((q) => ({ variantId: q.variant.id, modality: items.find((i) => i.variantId === q.variant.id)?.modality ?? "sale", ...q.result }));
  });
}

export async function customerSearchAction(q: string) {
  return run((ctx) => customerOptions(ctx, q.slice(0, 80)));
}

export async function duplicateCheckAction(document: string, phone: string) {
  return run((ctx) => findDuplicates(ctx, document.slice(0, 20), phone.slice(0, 20)));
}

export async function quickCustomerAction(input: unknown) {
  return run((ctx) => saveCustomer(ctx, input, { quick: true }), { revalidate: ["/clientes"] });
}

export async function availabilityAction(lines: { variantId: string; quantity: number }[]) {
  return run((ctx) => simulateAvailability(ctx, lines.slice(0, 100)));
}

export async function equipmentCheckAction(
  equipmentId: string,
  mode: "temporary" | "fixed",
  dates: { deliveryDate: string | null; eventDate: string | null; orderDate: string; deliveryWindowStart: string | null; pickupDate: string | null; pickupTime: string | null },
  orderId: string | null,
) {
  return run(async (ctx) => {
    const { start, end } = equipmentPeriod(dates, mode);
    return checkAvailability(ctx, equipmentId, start, end, orderId);
  });
}

export async function saveOrderAction(payload: unknown) {
  return run((ctx) => saveOrder(ctx, payload), { revalidate: R });
}

// ─────────── Ciclo de vida ───────────

function orderId(form: FormData) {
  const id = fd(form).str("orderId");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ValidationError("Pedido inválido");
  return id;
}

export async function confirmOrderAction(_: Prev, form: FormData) {
  return run((ctx) => confirmOrder(ctx, orderId(form), fd(form).opt("idempotencyKey")), { revalidate: R, message: "Pedido confirmado: estoque e equipamentos reservados." });
}

export async function dispatchOrderAction(_: Prev, form: FormData) {
  return run((ctx) => dispatchOrder(ctx, orderId(form), fd(form).opt("idempotencyKey")), { revalidate: R, message: "Expedição registrada." });
}

export async function deliverOrderAction(_: Prev, form: FormData) {
  return run((ctx) => deliverOrder(ctx, orderId(form), fd(form).str("notes")), { revalidate: R, message: "Entrega registrada." });
}

export async function closeOrderAction(_: Prev, form: FormData) {
  return run((ctx) => closeOrder(ctx, orderId(form)), { revalidate: R, message: "Pedido encerrado." });
}

export async function deleteDraftAction(_: Prev, form: FormData) {
  return run((ctx) => deleteDraft(ctx, orderId(form)), { revalidate: R });
}

export async function deleteOrderAction(_: Prev, form: FormData) {
  const res = await run((ctx) => deleteOrder(ctx, orderId(form), { reason: fd(form).str("reason") }), { revalidate: R, message: "Pedido excluído." });
  // O botão some ao excluir, então o redirecionamento é feito no servidor.
  if (res.ok) redirect("/pedidos?excluido=1");
  return res;
}

export async function cancelOrderAction(_: Prev, form: FormData) {
  return run(
    (ctx: Ctx) => {
      const f = fd(form);
      const returns = f.json<{ orderItemId: string; returnedOk: number; lost: number }[]>("returns") ?? [];
      return cancelOrder(ctx, orderId(form), { reason: f.str("reason"), returns, idempotencyKey: f.opt("idempotencyKey") });
    },
    { revalidate: R, message: "Pedido cancelado." },
  );
}

export async function recalcOrderAction(_: Prev, form: FormData) {
  return run((ctx) => recalculateOrder(ctx, orderId(form), fd(form).str("reason")), { revalidate: R, message: "Preços recalculados." });
}

// ─────────── Recebimentos ───────────

export async function registerPaymentAction(_: Prev, form: FormData) {
  return run(
    (ctx) => {
      const f = fd(form);
      const amount = parseCents(f.str("amount"));
      if (!amount || amount <= 0) throw new ValidationError("Informe o valor recebido.", { amount: "Valor inválido" });
      return registerPayment(ctx, {
        orderId: orderId(form),
        amountCents: amount,
        method: f.str("method"),
        accountId: f.str("accountId"),
        receivedOn: f.str("receivedOn"),
        reference: f.str("reference"),
        notes: f.str("notes"),
        installments: f.int("installments") ?? 1,
        consignmentLineId: f.opt("consignmentLineId"),
        idempotencyKey: f.str("idempotencyKey"),
      });
    },
    { revalidate: R, message: "Recebimento registrado." },
  );
}

export async function markOrderPaidAction(_: Prev, form: FormData) {
  return run((ctx) => markOrderPaid(ctx, { orderId: orderId(form), idempotencyKey: fd(form).str("idempotencyKey") }), { revalidate: R, message: "Pedido marcado como pago." });
}

export async function markOrderOpenAction(_: Prev, form: FormData) {
  return run((ctx) => markOrderOpen(ctx, { orderId: orderId(form) }), { revalidate: R, message: "Pedido marcado como em aberto." });
}

export async function reversePaymentAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => reversePayment(ctx, { paymentId: f.str("paymentId"), reason: f.str("reason"), idempotencyKey: f.opt("idempotencyKey") }), { revalidate: R, message: "Estorno registrado." });
}

export async function settleCardAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run(
    (ctx) => {
      const net = parseCents(f.str("net"));
      if (!net) throw new ValidationError("Informe o valor líquido creditado.", { net: "Obrigatório" });
      return settleCardReceivable(ctx, { receivableId: f.str("receivableId"), settledOn: f.str("settledOn"), netCents: net, accountId: f.str("accountId") });
    },
    { revalidate: R, message: "Crédito da operadora conciliado." },
  );
}

// ─────────── Consignação ───────────

export async function consignmentEventAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run(
    (ctx) => {
      const qty = f.int("quantity");
      if (qty === null || Number.isNaN(qty) || qty === 0) throw new ValidationError("Informe a quantidade.", { quantity: "Obrigatório" });
      const sign = f.str("correction") === "1" ? -1 : 1;
      return registerConsignmentEvent(ctx, {
        lineId: f.str("lineId"),
        kind: f.str("kind"),
        quantity: Math.abs(qty) * sign,
        condition: f.opt("condition"),
        reason: f.opt("reason"),
        idempotencyKey: f.str("idempotencyKey"),
      });
    },
    { revalidate: R, message: "Movimento de consignação registrado." },
  );
}

export async function importOrdersAction(payload: { dryRun: boolean; sheets: { name: string; rows: string[][] }[]; customerChoices: Record<string, string> }) {
  const { importOrders } = await import("@/server/services/order-import");
  return run((ctx) => importOrders(ctx, payload), payload.dryRun ? {} : { revalidate: [...R, "/clientes", "/produtos"], message: "Importação concluída." });
}
