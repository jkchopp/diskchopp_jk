import { describe, expect, it } from "vitest";
import {
  allocateProportionally,
  barrelCentsFromPerLiter,
  displayPerLiterCents,
  divRoundHalfUp,
  e4ToInput,
  parseCents,
  parseE4,
  perLiterE4FromBarrel,
} from "@/domain/money";
import { addDays, todayISO, zonedToInstant, formatDateBR, periodToInstants } from "@/domain/dates";
import { resolvePrice, editPrice, computeMargin, type VariantPricing } from "@/domain/pricing";
import { computeOrderTotals, itemsBelowMargin, TotalsError } from "@/domain/order-totals";
import {
  allocatePayment,
  boletoDueDate,
  DEFAULT_CREDIT_POLICY,
  derivePaymentStatus,
  simulateCredit,
  splitInstallments,
} from "@/domain/payments";
import { applyConsignmentEvent, ConsignmentError, pendingQuantity } from "@/domain/consignment";
import { planRoute } from "@/domain/routing";

const v30: VariantPricing = { variantId: "v30", liters: 30, costPerLiterE4: 70000, priceFixedE4: 120000, priceEventE4: 140000, version: 1 };
const v50: VariantPricing = { ...v30, variantId: "v50", liters: 50 };

describe("money", () => {
  it("arredonda meio para cima de forma simétrica", () => {
    expect(divRoundHalfUp(5n, 2n)).toBe(3n);
    expect(divRoundHalfUp(-5n, 2n)).toBe(-3n);
    expect(divRoundHalfUp(4n, 3n)).toBe(1n);
  });
  it("R$ 10,00/L x 30 L = R$ 300,00 e volta para R$ 10,00/L", () => {
    expect(barrelCentsFromPerLiter(100000, 30)).toBe(30000);
    expect(perLiterE4FromBarrel(30000, 30)).toBe(100000);
  });
  it("preserva o total do barril quando a divisão gera dízima", () => {
    const perLiter = perLiterE4FromBarrel(31000, 30); // 10,3333/L
    expect(perLiter).toBe(103333);
    expect(displayPerLiterCents(perLiter)).toBe(1033);
    // o total vem do barril editado, não do litro arredondado
    expect(editPrice("barrel", 31000, 30).barrelCents).toBe(31000);
  });
  it("interpreta números no formato brasileiro", () => {
    expect(parseCents("1.234,56")).toBe(123456);
    expect(parseCents("10")).toBe(1000);
    expect(parseCents("R$ 0,5")).toBe(50);
    expect(parseCents("abc")).toBeNull();
    expect(parseE4("10,3333")).toBe(103333);
    expect(parseE4("12")).toBe(120000);
    expect(e4ToInput(103333)).toBe("10,3333");
    expect(e4ToInput(120000)).toBe("12,00");
    expect(e4ToInput(105000)).toBe("10,50");
  });
  it("distribui sem perder centavos", () => {
    const r = allocateProportionally(100, [1, 1, 1]);
    expect(r.reduce((a, b) => a + b)).toBe(100);
  });
});

describe("dates", () => {
  it("soma dias corridos", () => {
    expect(addDays("2026-12-25", 10)).toBe("2027-01-04");
    expect(boletoDueDate("2026-02-20", 15)).toBe("2026-03-07");
  });
  it("usa America/Sao_Paulo", () => {
    expect(todayISO(new Date("2026-12-10T02:30:00Z"))).toBe("2026-12-09");
    expect(zonedToInstant("2026-12-09", "08:00").toISOString()).toBe("2026-12-09T11:00:00.000Z");
    expect(formatDateBR("2026-01-05")).toBe("05/01/2026");
    const p = periodToInstants("2026-12-01", "2026-12-31");
    expect(p.end.toISOString()).toBe("2027-01-01T03:00:00.000Z");
  });
});

describe("motor de preços (cenário 1 da seção 14)", () => {
  const rules = [
    { id: "r-prod", variantId: null, liters: [30, 50], priceE4: 110000, version: 1 },
    { id: "r-30", variantId: "v30", liters: [30], priceE4: 100000, version: 1 },
  ];
  it("30 L = R$ 300 (preço da variante do cliente)", () => {
    const r = resolvePrice({ customerKind: "fixed", modality: "sale", variant: v30, customerRules: rules });
    expect(r.origin).toBe("customer_variant");
    if (r.origin !== "missing") expect(r.barrelCents).toBe(30000);
  });
  it("50 L = R$ 550 (preço negociado do produto)", () => {
    const r = resolvePrice({ customerKind: "fixed", modality: "sale", variant: v50, customerRules: rules });
    expect(r.origin).toBe("customer_product");
    if (r.origin !== "missing") expect(r.barrelCents).toBe(55000);
  });
  it("manual prevalece", () => {
    const r = resolvePrice({ customerKind: "fixed", modality: "sale", variant: v30, customerRules: rules, manual: { basis: "barrel", barrelCents: 28000 } });
    expect(r.origin).toBe("manual");
    if (r.origin !== "missing") expect(r.perLiterE4).toBe(93333);
  });
  it("usa tabela padrão por tipo de cliente", () => {
    const fixed = resolvePrice({ customerKind: "fixed", modality: "sale", variant: v30, customerRules: [] });
    const event = resolvePrice({ customerKind: "event", modality: "sale", variant: v30, customerRules: [] });
    expect(fixed.origin !== "missing" && fixed.barrelCents).toBe(36000);
    expect(event.origin !== "missing" && event.barrelCents).toBe(42000);
  });
  it("sem tabela exige preço manual", () => {
    const r = resolvePrice({ customerKind: "event", modality: "sale", variant: { ...v30, priceEventE4: null }, customerRules: [] });
    expect(r.origin).toBe("missing");
  });
  it("bonificação cobra zero", () => {
    const r = resolvePrice({ customerKind: "fixed", modality: "bonus", variant: v30, customerRules: [] });
    expect(r.origin).toBe("bonus");
    if (r.origin !== "missing") {
      expect(r.barrelCents).toBe(0);
      expect(r.referenceBarrelCents).toBe(36000);
    }
  });
  it("margem e markup", () => {
    const m = computeMargin(30000, 21000);
    expect(m.marginBps).toBe(3000);
    expect(m.markupBps).toBe(4286);
    expect(computeMargin(0, 100).marginBps).toBeNull();
    expect(computeMargin(100, 0).markupBps).toBeNull();
  });
});

describe("totais do pedido", () => {
  const base = {
    items: [
      { key: "a", modality: "sale" as const, quantity: 2, liters: 30, barrelCents: 30000, costPerLiterE4: 70000 },
      { key: "b", modality: "bonus" as const, quantity: 1, liters: 30, barrelCents: 0, costPerLiterE4: 70000 },
      { key: "c", modality: "consignment" as const, quantity: 2, liters: 50, barrelCents: 55000, costPerLiterE4: 70000 },
    ],
    services: [{ key: "s", serviceId: "inst", charged: true, quantity: 1, unitCents: 5000 }],
    deliveryFeeCents: 3000,
    additions: [],
    discount: { type: "percent" as const, value: 1000, base: "products" as const },
  };
  it("separa venda, consignação e bonificação", () => {
    const t = computeOrderTotals(base);
    expect(t.salesSubtotalCents).toBe(60000);
    expect(t.consignedPotentialCents).toBe(110000);
    expect(t.bonusCostCents).toBe(2100 * 10);
    expect(t.discountCents).toBe(6000);
    expect(t.dueTotalCents).toBe(60000 + 5000 + 3000 - 6000);
  });
  it("bloqueia acréscimo duplicado de serviço", () => {
    expect(() => computeOrderTotals({ ...base, additions: [{ label: "Instalação", amountCents: 5000, serviceId: "inst" }] })).toThrow(TotalsError);
  });
  it("desconto não excede a base", () => {
    expect(() => computeOrderTotals({ ...base, discount: { type: "amount", value: 999999, base: "products" } })).toThrow(TotalsError);
  });
  it("identifica itens abaixo da margem mínima", () => {
    const t = computeOrderTotals({ ...base, items: [{ key: "x", modality: "sale", quantity: 1, liters: 30, barrelCents: 22000, costPerLiterE4: 70000 }], discount: null });
    expect(itemsBelowMargin(t, 2000)).toEqual(["x"]);
  });
});

describe("pagamentos", () => {
  it("R$ 999,99 permite 2x sem juros; R$ 1.000,00 permite 3x", () => {
    const a = simulateCredit(99999, 2, DEFAULT_CREDIT_POLICY);
    expect(a.interestFreeMax).toBe(2);
    expect(a.allowed).toBe(true);
    expect(a.interestCents).toBe(0);
    const a3 = simulateCredit(99999, 3, DEFAULT_CREDIT_POLICY);
    expect(a3.withInterest).toBe(true);
    expect(a3.interestCents).toBe(4500);
    const b = simulateCredit(100000, 3, DEFAULT_CREDIT_POLICY);
    expect(b.interestFreeMax).toBe(3);
    expect(b.withInterest).toBe(false);
    expect(b.totalCustomerCents).toBe(100000);
    expect(b.feeCents).toBe(3490);
    expect(b.netExpectedCents).toBe(96510);
  });
  it("taxa não cadastrada vira pendência", () => {
    const r = simulateCredit(50000, 3, { ...DEFAULT_CREDIT_POLICY, interestBps: {} });
    expect(r.allowed).toBe(false);
    expect(r.pending.length).toBeGreaterThan(0);
  });
  it("parcelas somam o total", () => {
    expect(splitInstallments(10000, 3)).toEqual([3334, 3333, 3333]);
  });
  it("situação financeira", () => {
    expect(derivePaymentStatus(50000, 30000)).toBe("partial");
    expect(derivePaymentStatus(50000, 50000)).toBe("paid");
    expect(derivePaymentStatus(50000, 60000)).toBe("overpaid");
    expect(derivePaymentStatus(0, 0)).toBe("nothing_due");
  });
  it("aloca recebimento e calcula excedente", () => {
    const r = allocatePayment(70000, [
      { chargeId: "a", openCents: 50000, dueDate: "2026-01-01" },
      { chargeId: "b", openCents: 10000, dueDate: "2026-01-05" },
    ], "b");
    expect(r.allocations).toEqual([{ chargeId: "b", amountCents: 10000 }, { chargeId: "a", amountCents: 50000 }]);
    expect(r.excessCents).toBe(10000);
  });
});

describe("consignação", () => {
  const q = { delivered: 2, consumed: 0, returnedOk: 0, returnedLoss: 0, emptiesReturned: 0 };
  it("consome um e devolve outro", () => {
    const a = applyConsignmentEvent(q, "consume", 1);
    const b = applyConsignmentEvent(a, "return_ok", 1);
    expect(pendingQuantity(b)).toBe(0);
  });
  it("bloqueia acima do entregue", () => {
    expect(() => applyConsignmentEvent(q, "consume", 3)).toThrow(ConsignmentError);
  });
  it("vazio recolhido não excede consumidos", () => {
    expect(() => applyConsignmentEvent(q, "empty_return", 1)).toThrow(ConsignmentError);
  });
});

describe("rotas", () => {
  const t0 = Date.UTC(2026, 11, 9, 11, 0);
  it("sinaliza endereço pendente e conflito de janela", () => {
    const plan = planRoute({
      start: { lat: -23.55, lng: -46.63 },
      startTime: t0,
      stops: [
        { id: "a", point: { lat: -23.6, lng: -46.7 }, serviceMinutes: 20, windowEnd: t0 + 30 * 60000 },
        { id: "b", point: { lat: -23.4, lng: -46.5 }, serviceMinutes: 20, windowEnd: t0 + 35 * 60000 },
        { id: "c", point: null, serviceMinutes: 10 },
      ],
    });
    expect(plan.pendingAddress).toEqual(["c"]);
    expect(plan.conflicts.length).toBeGreaterThan(0);
  });
  it("respeita parada travada", () => {
    const plan = planRoute({
      start: { lat: 0, lng: 0 },
      startTime: t0,
      stops: [
        { id: "near", point: { lat: 0.01, lng: 0 }, serviceMinutes: 5 },
        { id: "far", point: { lat: 0.5, lng: 0 }, serviceMinutes: 5, lockedPosition: 0 },
        { id: "mid", point: { lat: 0.2, lng: 0 }, serviceMinutes: 5 },
      ],
    });
    expect(plan.stops[0].id).toBe("far");
  });
});
