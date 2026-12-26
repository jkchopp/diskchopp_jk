/**
 * Regras de pagamento: crédito (parcelamento, juros repassados e taxa da operadora),
 * débito, boleto e situação financeira.
 */
import { addDays } from "./dates";
import { applyBps, type Bps, type Cents } from "./money";

export type PaymentMethod = "pix" | "cash" | "debit" | "credit" | "boleto" | "transfer";

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  pix: "PIX",
  cash: "Dinheiro",
  debit: "Débito",
  credit: "Crédito",
  boleto: "Boleto",
  transfer: "Transferência",
};

export interface CreditPolicy {
  /** Limite (centavos) a partir do qual vale `maxInstallmentsAbove`. Padrão R$ 1.000,00. */
  thresholdCents: Cents;
  /** Parcelas sem juros abaixo do limite. Padrão 2. */
  maxInstallmentsBelow: number;
  /** Parcelas sem juros a partir do limite. Padrão 3. */
  maxInstallmentsAbove: number;
  /** Máximo absoluto de parcelas aceitas pela máquina (com juros acima do limite). */
  maxInstallments: number;
  /** Juros da máquina repassados ao cliente, por número de parcelas (bps sobre o valor base). */
  interestBps: Record<string, Bps>;
  /** Taxa descontada pela operadora no crédito, por número de parcelas (bps sobre o total cobrado). */
  creditFeeBps: Record<string, Bps>;
  /** Taxa do débito (bps). */
  debitFeeBps: Bps | null;
  /** Dias para liquidação da operadora (crédito/débito). */
  settlementDaysCredit: number;
  settlementDaysDebit: number;
}

export const DEFAULT_CREDIT_POLICY: CreditPolicy = {
  thresholdCents: 100000,
  maxInstallmentsBelow: 2,
  maxInstallmentsAbove: 3,
  maxInstallments: 6,
  interestBps: { "3": 450, "4": 600, "5": 750, "6": 900 },
  creditFeeBps: { "1": 299, "2": 349, "3": 349, "4": 399, "5": 399, "6": 399 },
  debitFeeBps: 139,
  settlementDaysCredit: 30,
  settlementDaysDebit: 1,
};

export interface CreditSimulation {
  baseCents: Cents;
  installments: number;
  interestFreeMax: number;
  maxInstallments: number;
  allowed: boolean;
  withInterest: boolean;
  interestBps: Bps | null;
  interestCents: Cents;
  totalCustomerCents: Cents;
  installmentValues: Cents[];
  feeBps: Bps | null;
  feeCents: Cents | null;
  netExpectedCents: Cents | null;
  /** Pendências de configuração (taxa não cadastrada). */
  pending: string[];
  error?: string;
}

/** Divide um total em n parcelas; a diferença de centavos vai para a primeira. */
export function splitInstallments(total: Cents, n: number): Cents[] {
  const base = Math.floor(total / n);
  const rest = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i === 0 ? rest : 0));
}

export function interestFreeLimit(baseCents: Cents, policy: CreditPolicy): number {
  return baseCents >= policy.thresholdCents ? policy.maxInstallmentsAbove : policy.maxInstallmentsBelow;
}

export function simulateCredit(baseCents: Cents, installments: number, policy: CreditPolicy): CreditSimulation {
  const interestFreeMax = interestFreeLimit(baseCents, policy);
  const maxInstallments = Math.max(policy.maxInstallments, interestFreeMax);
  const pending: string[] = [];
  const result: CreditSimulation = {
    baseCents,
    installments,
    interestFreeMax,
    maxInstallments,
    allowed: true,
    withInterest: false,
    interestBps: 0,
    interestCents: 0,
    totalCustomerCents: baseCents,
    installmentValues: [],
    feeBps: null,
    feeCents: null,
    netExpectedCents: null,
    pending,
  };
  if (!Number.isInteger(installments) || installments < 1 || installments > maxInstallments) {
    return { ...result, allowed: false, error: `Parcelamento permitido: 1x a ${maxInstallments}x` };
  }
  if (installments > interestFreeMax) {
    result.withInterest = true;
    const rate = policy.interestBps[String(installments)];
    if (rate === undefined || rate === null) {
      pending.push(`Juros da máquina para ${installments}x não cadastrados`);
      result.interestBps = null;
      result.allowed = false;
    } else {
      result.interestBps = rate;
      result.interestCents = applyBps(baseCents, rate);
    }
  }
  result.totalCustomerCents = baseCents + result.interestCents;
  result.installmentValues = splitInstallments(result.totalCustomerCents, installments);
  const fee = policy.creditFeeBps[String(installments)];
  if (fee === undefined || fee === null) {
    pending.push(`Taxa da operadora para crédito ${installments}x não cadastrada`);
  } else {
    result.feeBps = fee;
    result.feeCents = applyBps(result.totalCustomerCents, fee);
    result.netExpectedCents = result.totalCustomerCents - result.feeCents;
  }
  return result;
}

export function simulateDebit(amountCents: Cents, policy: CreditPolicy) {
  if (policy.debitFeeBps === null || policy.debitFeeBps === undefined) {
    return { feeBps: null, feeCents: null, netExpectedCents: null, pending: ["Taxa de débito não cadastrada"] };
  }
  const feeCents = applyBps(amountCents, policy.debitFeeBps);
  return { feeBps: policy.debitFeeBps, feeCents, netExpectedCents: amountCents - feeCents, pending: [] as string[] };
}

/** Vencimento do boleto em dias corridos a partir da emissão. */
export function boletoDueDate(issueDate: string, days: number): string {
  if (!Number.isInteger(days) || days < 0 || days > 365) throw new Error("Prazo do boleto inválido");
  return addDays(issueDate, days);
}

/** Rótulo do acréscimo criado automaticamente pela taxa do boleto. */
export const BOLETO_FEE_LABEL = "Taxa do boleto";

/**
 * A taxa do boleto é cobrada do cliente: vira um acréscimo "Taxa do boleto" no pedido (soma de todas as
 * linhas de boleto). Substitui o acréscimo automático anterior, sem mexer nos acréscimos digitados.
 */
export function syncBoletoFeeAddition<A extends { label: string; amountCents: number }>(
  additions: A[],
  plan: { method: string; boleto?: { feeCents?: number | null } | null }[],
  make: (feeCents: number) => A,
): A[] {
  const fee = plan.reduce((t, p) => t + (p.method === "boleto" ? Math.max(0, Math.round(p.boleto?.feeCents ?? 0)) : 0), 0);
  const rest = additions.filter((a) => a.label.trim() !== BOLETO_FEE_LABEL);
  return fee > 0 ? [...rest, make(fee)] : rest;
}

/** Dados de boleto gravados no plano de pagamento do pedido. */
export interface BoletoPlanData {
  /** Código de identificação do boleto preenchido pela equipe (texto: preserva zeros à esquerda). */
  idCode?: string | null;
  /** Linha digitável / código de barras (opcional, independente da identificação). */
  code?: string | null;
  dueDate?: string | null;
  /** Prazo em dias corridos a partir da emissão. */
  days?: number | null;
  /** Taxa do boleto cobrada do cliente (centavos). */
  feeCents?: number | null;
}

/** Linha digitável (47/48 dígitos) ou código de barras (44): sequência longa só de números. */
export function looksLikeTypeableLine(s: string): boolean {
  const d = s.replace(/[\s.\-]/g, "");
  return /^\d{40,48}$/.test(d);
}

/**
 * Identificação e linha digitável do boleto. Pedidos antigos tinham um único campo "Código / linha digitável":
 * se ele não parece linha digitável, é tratado como o código de identificação.
 */
export function boletoIdentification(b: BoletoPlanData | null | undefined): { idCode: string | null; typeableLine: string | null } {
  const id = (b?.idCode ?? "").trim();
  const code = (b?.code ?? "").trim();
  if (id) return { idCode: id, typeableLine: code || null };
  if (!code) return { idCode: null, typeableLine: null };
  return looksLikeTypeableLine(code) ? { idCode: null, typeableLine: code } : { idCode: code, typeableLine: null };
}

export type PaymentStatus = "nothing_due" | "open" | "partial" | "paid" | "overpaid";

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  nothing_due: "Sem cobrança",
  open: "Em aberto",
  partial: "Parcial",
  paid: "Pago",
  overpaid: "Pago (excedente a regularizar)",
};

export function derivePaymentStatus(dueCents: Cents, paidCents: Cents): PaymentStatus {
  if (dueCents <= 0) return paidCents > 0 ? "overpaid" : "nothing_due";
  if (paidCents <= 0) return "open";
  if (paidCents < dueCents) return "partial";
  if (paidCents === dueCents) return "paid";
  return "overpaid";
}

export interface AllocationTarget {
  chargeId: string;
  openCents: Cents;
  dueDate: string | null;
}

/**
 * Aloca um recebimento às cobranças em aberto (mais antigas primeiro, ou a
 * cobrança preferida). O que sobrar é excedente a regularizar.
 */
export function allocatePayment(
  amountCents: Cents,
  targets: AllocationTarget[],
  preferredChargeId?: string | null,
): { allocations: { chargeId: string; amountCents: Cents }[]; excessCents: Cents } {
  const ordered = [...targets].sort((a, b) => {
    if (preferredChargeId) {
      if (a.chargeId === preferredChargeId) return -1;
      if (b.chargeId === preferredChargeId) return 1;
    }
    return (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999");
  });
  let remaining = amountCents;
  const allocations: { chargeId: string; amountCents: Cents }[] = [];
  for (const t of ordered) {
    if (remaining <= 0) break;
    if (t.openCents <= 0) continue;
    const take = Math.min(remaining, t.openCents);
    allocations.push({ chargeId: t.chargeId, amountCents: take });
    remaining -= take;
  }
  return { allocations, excessCents: remaining };
}
