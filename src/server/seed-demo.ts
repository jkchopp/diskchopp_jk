/**
 * Pedidos de demonstração criados pelos próprios serviços de domínio
 * (mesmas regras, efeitos e auditoria da aplicação).
 */
import { addDays, todayISO } from "@/domain/dates";
import { loadSessionUser } from "./auth/users-repo";
import type { Ctx } from "./context";
import type { SeedResult } from "./seed";
import { registerConsignmentEvent } from "./services/consignment";
import { confirmOrder, dispatchOrder, saveOrder } from "./services/orders";
import { registerPayment } from "./services/payments";

export async function ctxFor(userId: string): Promise<Ctx> {
  const user = await loadSessionUser(userId);
  if (!user) throw new Error("Usuário de seed não encontrado");
  return { user };
}

export async function seedDemoOrders(seed: SeedResult) {
  const commercial = await ctxFor(seed.users.commercial);
  const stock = await ctxFor(seed.users.stock);
  const finance = await ctxFor(seed.users.finance);
  const today = todayISO();
  const addr = { street: "Rua das Torneiras", number: "10", district: "Centro", city: "São Paulo", state: "SP", lat: -23.5489, lng: -46.6388 };

  // 1) Ponto fixo: venda + bonificação + consignação, expedido, consumo parcial e pagamento.
  const o1 = await saveOrder(commercial, {
    customerId: seed.customers.bar,
    orderDate: addDays(today, -3),
    deliveryDate: addDays(today, -2),
    deliveryWindowStart: "14:00",
    deliveryWindowEnd: "17:00",
    deliveryAddress: addr,
    onsiteContactName: "Zé",
    onsiteContactPhone: "11911110001",
    driverId: seed.users.logistics,
    deliveryNotes: "Entrar pelos fundos. Barris na câmara fria.",
    internalNotes: "Cliente parceiro — negociar volume em dezembro.",
    items: [
      { variantId: seed.variants.pilsen30, modality: "sale", quantity: 2 },
      { variantId: seed.variants.pilsen50, modality: "consignment", quantity: 2 },
      { variantId: seed.variants.vinho20, modality: "bonus", quantity: 1 },
    ],
    paymentPlan: [{ method: "pix", amountCents: 60000 }],
  });
  await confirmOrder(commercial, o1.id, `seed-confirm-${o1.id}`);
  await dispatchOrder(stock, o1.id, `seed-dispatch-${o1.id}`);
  await registerPayment(finance, { orderId: o1.id, amountCents: 30000, method: "pix", accountId: seed.accounts.bank, receivedOn: addDays(today, -2), reference: "PIX E2E-FICTICIO-1", idempotencyKey: `seed-pay-${o1.id}` });

  // 2) Evento confirmado com chopeira temporária, instalação e boleto.
  const o2 = await saveOrder(commercial, {
    customerId: seed.customers.maria,
    orderDate: today,
    eventDate: addDays(today, 3),
    eventStart: "18:00",
    eventEnd: "23:00",
    eventLocation: "Salão Festa Boa (fictício)",
    deliveryDate: addDays(today, 3),
    deliveryWindowStart: "13:00",
    deliveryWindowEnd: "15:00",
    pickupDate: addDays(today, 4),
    pickupTime: "10:00",
    deliveryAddress: { street: "Rua da Festa", number: "77", district: "Mooca", city: "São Paulo", state: "SP", lat: -23.5505, lng: -46.5996 },
    onsiteContactName: "Maria",
    onsiteContactPhone: "11933330003",
    driverId: seed.users.logistics2,
    deliveryNotes: "Montar chopeira próxima ao bar. Levar 2 cilindros.",
    items: [
      { variantId: seed.variants.ipa30, modality: "sale", quantity: 1 },
      { variantId: seed.variants.pilsen50, modality: "consignment", quantity: 2 },
    ],
    services: [{ serviceId: seed.services.install, quantity: 1, unitCents: 8000, charged: true, responsibleId: seed.users.logistics2 }],
    equipment: [{ equipmentId: seed.equipment["CH-02"], mode: "temporary", location: "Salão Festa Boa" }],
    paymentPlan: [{ method: "boleto", amountCents: 62000, boleto: { issueDate: today, days: 15, code: "34191.79001 01043.510047 91020.150008 1 00000000000000" } }],
  });
  await confirmOrder(commercial, o2.id, `seed-confirm-${o2.id}`);

  // 3) Rascunho de orçamento eventual.
  await saveOrder(commercial, {
    customerId: seed.customers.joao,
    orderDate: today,
    eventDate: addDays(today, 20),
    eventLocation: "Sítio Recanto (fictício)",
    items: [{ variantId: seed.variants.pilsen50, modality: "sale", quantity: 3 }],
  });

  // Consumo de 1 consignado do pedido 1.
  const { listConsignments } = await import("./services/consignment");
  const lines = await listConsignments(commercial, { customerId: seed.customers.bar });
  if (lines[0]) await registerConsignmentEvent(commercial, { lineId: lines[0].id, kind: "consume", quantity: 1, idempotencyKey: `seed-consume-${lines[0].id}` });
}
