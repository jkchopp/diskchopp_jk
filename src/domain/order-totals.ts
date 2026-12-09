/**
 * Totais do pedido.
 *
 * - Venda: entra no total exigível.
 * - Consignação: valor potencial; só vira exigível após consumo (cobrança própria).
 * - Bonificação: cobrança zero; o custo é registrado.
 * - Serviços cobrados entram uma única vez.
 * - Taxa de entrega e acréscimos identificados entram no total exigível.
 * - Desconto (R$ ou %) aplica-se sobre a base escolhida e nunca excede a base.
 */
import { allocateProportionally, applyBps, costCents, type Bps, type Cents, type PriceE4 } from "./money";
import { computeMargin, isBelowMinimumMargin, type MarginResult, type Modality } from "./pricing";

export type DiscountType = "amount" | "percent";
export type DiscountBase = "products" | "products_services" | "total";

export const DISCOUNT_BASE_LABEL: Record<DiscountBase, string> = {
  products: "Produtos vendidos",
  products_services: "Produtos + serviços",
  total: "Produtos + serviços + taxas",
};

export interface TotalsItem {
  key: string;
  modality: Modality;
  quantity: number;
  liters: number;
  barrelCents: Cents;
  costPerLiterE4: PriceE4;
}

export interface TotalsService {
  key: string;
  serviceId: string;
  charged: boolean;
  quantity: number;
  unitCents: Cents;
}

export interface TotalsAddition {
  label: string;
  amountCents: Cents;
  serviceId?: string | null;
}

export interface TotalsInput {
  items: TotalsItem[];
  services: TotalsService[];
  deliveryFeeCents: Cents;
  additions: TotalsAddition[];
  discount: { type: DiscountType; value: number; base: DiscountBase } | null;
}

export interface ItemTotals {
  key: string;
  modality: Modality;
  lineCents: Cents;
  costCents: Cents;
  liters: number;
  discountShareCents: Cents;
  margin: MarginResult;
}

export interface OrderTotals {
  salesSubtotalCents: Cents;
  consignedPotentialCents: Cents;
  bonusCostCents: Cents;
  servicesTotalCents: Cents;
  deliveryFeeCents: Cents;
  additionsTotalCents: Cents;
  discountBaseCents: Cents;
  discountCents: Cents;
  /** Total exigível na confirmação (sem consignação). */
  dueTotalCents: Cents;
  saleCostCents: Cents;
  consignedCostCents: Cents;
  litersSold: number;
  litersConsigned: number;
  litersBonus: number;
  items: ItemTotals[];
  /** Margem estimada sobre a parte vendida (receita líquida de desconto). */
  saleMargin: MarginResult;
}

export class TotalsError extends Error {}

export function computeOrderTotals(input: TotalsInput): OrderTotals {
  for (const it of input.items) {
    if (!Number.isInteger(it.quantity) || it.quantity <= 0) throw new TotalsError("Quantidade deve ser inteira e positiva");
    if (it.barrelCents < 0) throw new TotalsError("Preço não pode ser negativo");
  }
  for (const a of input.additions) {
    if (a.amountCents < 0) throw new TotalsError("Acréscimo não pode ser negativo");
    if (a.serviceId && input.services.some((s) => s.charged && s.serviceId === a.serviceId)) {
      throw new TotalsError(`O acréscimo "${a.label}" duplica um serviço técnico cobrado`);
    }
  }
  const items: ItemTotals[] = input.items.map((it) => ({
    key: it.key,
    modality: it.modality,
    liters: it.liters * it.quantity,
    lineCents: it.modality === "bonus" ? 0 : it.barrelCents * it.quantity,
    costCents: costCents(it.costPerLiterE4, it.liters, it.quantity),
    discountShareCents: 0,
    margin: computeMargin(0, 0),
  }));

  const sum = (f: (i: ItemTotals) => number, m: Modality) =>
    items.filter((i) => i.modality === m).reduce((a, i) => a + f(i), 0);

  const salesSubtotalCents = sum((i) => i.lineCents, "sale");
  const consignedPotentialCents = sum((i) => i.lineCents, "consignment");
  const bonusCostCents = sum((i) => i.costCents, "bonus");
  const saleCostCents = sum((i) => i.costCents, "sale");
  const consignedCostCents = sum((i) => i.costCents, "consignment");
  const servicesTotalCents = input.services.filter((s) => s.charged).reduce((a, s) => a + s.unitCents * s.quantity, 0);
  const additionsTotalCents = input.additions.reduce((a, x) => a + x.amountCents, 0);
  const deliveryFeeCents = Math.max(0, input.deliveryFeeCents || 0);

  let discountBaseCents = 0;
  let discountCents = 0;
  if (input.discount && input.discount.value > 0) {
    discountBaseCents =
      input.discount.base === "products"
        ? salesSubtotalCents
        : input.discount.base === "products_services"
          ? salesSubtotalCents + servicesTotalCents
          : salesSubtotalCents + servicesTotalCents + additionsTotalCents + deliveryFeeCents;
    discountCents =
      input.discount.type === "amount" ? input.discount.value : applyBps(discountBaseCents, input.discount.value as Bps);
    if (input.discount.type === "percent" && input.discount.value > 10000) throw new TotalsError("Desconto acima de 100%");
    if (discountCents > discountBaseCents) throw new TotalsError("Desconto maior que a base de cálculo");
  }

  // Parcela do desconto atribuída aos itens vendidos, para margem por item.
  const saleItems = items.filter((i) => i.modality === "sale");
  const productShareOfDiscount =
    discountBaseCents > 0 ? Math.round((discountCents * salesSubtotalCents) / discountBaseCents) : 0;
  const shares = allocateProportionally(productShareOfDiscount, saleItems.map((i) => i.lineCents));
  saleItems.forEach((i, idx) => (i.discountShareCents = shares[idx]));
  for (const i of items) {
    i.margin = i.modality === "bonus" ? computeMargin(0, i.costCents) : computeMargin(i.lineCents - i.discountShareCents, i.costCents);
  }

  const dueTotalCents = salesSubtotalCents + servicesTotalCents + additionsTotalCents + deliveryFeeCents - discountCents;

  return {
    salesSubtotalCents,
    consignedPotentialCents,
    bonusCostCents,
    servicesTotalCents,
    deliveryFeeCents,
    additionsTotalCents,
    discountBaseCents,
    discountCents,
    dueTotalCents,
    saleCostCents,
    consignedCostCents,
    litersSold: sum((i) => i.liters, "sale"),
    litersConsigned: sum((i) => i.liters, "consignment"),
    litersBonus: sum((i) => i.liters, "bonus"),
    items,
    saleMargin: computeMargin(salesSubtotalCents - productShareOfDiscount, saleCostCents),
  };
}

/** Itens comerciais (venda/consignação) abaixo da margem mínima. */
export function itemsBelowMargin(totals: OrderTotals, minBps: number): string[] {
  return totals.items
    .filter((i) => i.modality !== "bonus" && isBelowMinimumMargin(i.margin, minBps))
    .map((i) => i.key);
}
