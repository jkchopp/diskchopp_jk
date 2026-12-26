import { describe, expect, it } from "vitest";
import { commissionRate, computeCommissions, monthLabel, monthRange } from "@/domain/commission";

describe("comissão de vendedor", () => {
  it("R$ 1/L abaixo de 200 L e R$ 2/L a partir de 200 L (sobre todos os litros)", () => {
    expect(commissionRate(0)).toBe(100);
    expect(commissionRate(199)).toBe(100);
    expect(commissionRate(200)).toBe(200);
    expect(commissionRate(450)).toBe(200);
  });

  it("aplica a faixa por cliente e soma por vendedor", () => {
    const r = computeCommissions([
      { sellerId: "b", sellerName: "Bruno", customerId: "1", customerName: "Bar Um", liters: 150, orders: 3 },
      { sellerId: "a", sellerName: "Ana", customerId: "2", customerName: "Festa Dois", liters: 200, orders: 1 },
      { sellerId: "b", sellerName: "Bruno", customerId: "3", customerName: "Bar Três", liters: 250, orders: 5 },
    ]);
    expect(r.sellers.map((s) => [s.sellerName, s.liters, s.commissionCents])).toEqual([
      ["Ana", 200, 40000],
      ["Bruno", 400, 15000 + 50000],
    ]);
    expect(r.sellers[1].customers.map((c) => [c.customerName, c.rateCents, c.litersToTier])).toEqual([
      ["Bar Três", 200, 0],
      ["Bar Um", 100, 50],
    ]);
    expect(r.totalCents).toBe(105000);
    expect(r.totalLiters).toBe(600);
  });

  it("intervalo e nome do mês", () => {
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthRange("2026-13")).toBeNull();
    expect(monthRange("x")).toBeNull();
    expect(monthLabel("2026-12")).toBe("dezembro de 2026");
  });
});
