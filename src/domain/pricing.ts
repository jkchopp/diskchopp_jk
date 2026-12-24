/**
 * Motor de preços.
 *
 * Prioridade:
 *  1. manual            — preço informado no item por usuário autorizado
 *  2. customer_variant  — preço do cliente para o produto + litragem
 *  3. customer_product  — preço negociado por litro do produto, para as litragens selecionadas
 *  4. variant_default   — preço padrão da variante para o tipo de cliente (fixo/evento)
 *
 * Bonificação tem regra própria: cobrança zero (origem "bonus").
 */
import {
  barrelCentsFromPerLiter,
  perLiterE4FromBarrel,
  type Cents,
  type PriceE4,
} from "./money";

export type CustomerKind = "fixed" | "event";
export type Modality = "sale" | "consignment" | "bonus";
export type PriceBasis = "liter" | "barrel";
export type PriceOrigin = "manual" | "customer_variant" | "customer_product" | "variant_default" | "bonus";

export const PRICE_ORIGIN_LABEL: Record<PriceOrigin | "missing" | "import", string> = {
  manual: "Manual",
  customer_variant: "Cliente (litragem)",
  customer_product: "Cliente (produto/L)",
  variant_default: "Tabela padrão",
  bonus: "Bonificação",
  missing: "Sem preço — informe manual",
  import: "Importado (Base44)",
};

export interface VariantPricing {
  variantId: string;
  liters: number;
  costPerLiterE4: PriceE4;
  priceFixedE4: PriceE4 | null;
  priceEventE4: PriceE4 | null;
  /** Versão da variante (incrementa a cada alteração de preço). */
  version: number;
}

export interface CustomerPriceRule {
  id: string;
  /** null = regra por produto (aplica-se às litragens em `liters`). */
  variantId: string | null;
  liters: number[];
  priceE4: PriceE4;
  version: number;
}

export interface ManualPrice {
  basis: PriceBasis;
  /** Preço por litro E4 quando basis = liter. */
  perLiterE4?: PriceE4;
  /** Valor do barril em centavos quando basis = barrel. */
  barrelCents?: Cents;
}

export interface PriceInput {
  customerKind: CustomerKind;
  modality: Modality;
  variant: VariantPricing;
  customerRules: CustomerPriceRule[];
  manual?: ManualPrice | null;
}

export interface ResolvedPrice {
  origin: PriceOrigin;
  basis: PriceBasis;
  /** Preço por litro E4 (exato quando basis=liter; derivado com 4 casas quando basis=barrel). */
  perLiterE4: PriceE4;
  /** Valor unitário do barril em centavos (fonte de cálculo do total). */
  barrelCents: Cents;
  /** Referência da regra aplicada, gravada na fotografia comercial. */
  ruleRef: string;
  /** Preço de referência (sem bonificação) para informação. */
  referenceBarrelCents?: Cents;
}

export type PriceResult = ResolvedPrice | { origin: "missing" };

export function priceFromBasis(basis: PriceBasis, value: number, liters: number): { perLiterE4: PriceE4; barrelCents: Cents } {
  if (basis === "liter") return { perLiterE4: value, barrelCents: barrelCentsFromPerLiter(value, liters) };
  return { perLiterE4: perLiterE4FromBarrel(value, liters), barrelCents: value };
}

function resolveCommercial(input: PriceInput): PriceResult {
  const { variant, manual, customerRules, customerKind } = input;
  if (manual) {
    const value = manual.basis === "liter" ? manual.perLiterE4 : manual.barrelCents;
    if (value === undefined || value === null || value < 0 || !Number.isSafeInteger(value)) {
      return { origin: "missing" };
    }
    return { origin: "manual", basis: manual.basis, ...priceFromBasis(manual.basis, value, variant.liters), ruleRef: "manual" };
  }
  const byVariant = customerRules.find((r) => r.variantId === variant.variantId);
  if (byVariant) {
    return {
      origin: "customer_variant",
      basis: "liter",
      ...priceFromBasis("liter", byVariant.priceE4, variant.liters),
      ruleRef: `customer_price:${byVariant.id}@v${byVariant.version}`,
    };
  }
  const byProduct = customerRules.find((r) => r.variantId === null && r.liters.includes(variant.liters));
  if (byProduct) {
    return {
      origin: "customer_product",
      basis: "liter",
      ...priceFromBasis("liter", byProduct.priceE4, variant.liters),
      ruleRef: `customer_price:${byProduct.id}@v${byProduct.version}`,
    };
  }
  const table = customerKind === "fixed" ? variant.priceFixedE4 : variant.priceEventE4;
  if (table !== null && table !== undefined) {
    return {
      origin: "variant_default",
      basis: "liter",
      ...priceFromBasis("liter", table, variant.liters),
      ruleRef: `variant:${variant.variantId}@v${variant.version}:${customerKind}`,
    };
  }
  return { origin: "missing" };
}

export function resolvePrice(input: PriceInput): PriceResult {
  if (input.modality === "bonus") {
    const ref = resolveCommercial({ ...input, manual: null });
    return {
      origin: "bonus",
      basis: "barrel",
      perLiterE4: 0,
      barrelCents: 0,
      ruleRef: "bonus",
      referenceBarrelCents: ref.origin === "missing" ? undefined : ref.barrelCents,
    };
  }
  return resolveCommercial(input);
}

/**
 * Recalcula a outra base quando o usuário edita uma delas no formulário.
 * O valor editado é preservado como origem do cálculo.
 */
export function editPrice(basis: PriceBasis, value: number, liters: number) {
  return { basis, ...priceFromBasis(basis, value, liters) };
}

export interface MarginResult {
  revenueCents: Cents;
  costCents: Cents;
  profitCents: Cents;
  /** Margem em bps; null quando receita = 0. */
  marginBps: number | null;
  /** Markup em bps; null quando custo = 0. */
  markupBps: number | null;
}

export function computeMargin(revenueCents: Cents, costCentsValue: Cents): MarginResult {
  const profit = revenueCents - costCentsValue;
  return {
    revenueCents,
    costCents: costCentsValue,
    profitCents: profit,
    marginBps: revenueCents > 0 ? Math.round((profit * 10000) / revenueCents) : null,
    markupBps: costCentsValue > 0 ? Math.round((profit * 10000) / costCentsValue) : null,
  };
}

export function isBelowMinimumMargin(m: MarginResult, minBps: number): boolean {
  if (m.revenueCents <= 0) return m.costCents > 0;
  return (m.marginBps ?? 0) < minBps;
}
