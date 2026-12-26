/**
 * Comissão de vendedor por indicação de cliente.
 *
 * Regra: para cada cliente indicado, no mês, o vendedor ganha R$ 1,00 por litro
 * comprado; se o cliente comprar 200 L ou mais no mês, o valor passa a R$ 2,00 por
 * litro sobre todos os litros daquele cliente no mês.
 *
 * Litros comprados = litros vendidos (modalidade venda) + litros consignados já
 * consumidos, em pedidos confirmados, expedidos, entregues ou encerrados, pela data
 * do pedido. Bonificações, cancelados e excluídos não contam.
 */
export const COMMISSION_RULE = {
  baseCentsPerLiter: 100,
  tierCentsPerLiter: 200,
  tierMinLiters: 200,
} as const;

export const COMMISSION_RULE_TEXT = "R$ 1,00 por litro; a partir de 200 L do cliente no mês, R$ 2,00 por litro (sobre todos os litros do mês).";

export function commissionRate(liters: number): number {
  return liters >= COMMISSION_RULE.tierMinLiters ? COMMISSION_RULE.tierCentsPerLiter : COMMISSION_RULE.baseCentsPerLiter;
}

export interface CommissionInputRow {
  sellerId: string;
  sellerName: string;
  customerId: string;
  customerName: string;
  liters: number;
  orders: number;
}

export interface CommissionCustomer {
  customerId: string;
  customerName: string;
  liters: number;
  orders: number;
  rateCents: number;
  commissionCents: number;
  /** Litros que faltam para a faixa de R$ 2,00 (0 quando já atingiu). */
  litersToTier: number;
}

export interface CommissionSeller {
  sellerId: string;
  sellerName: string;
  liters: number;
  commissionCents: number;
  customers: CommissionCustomer[];
}

/** Agrupa por vendedor e aplica a faixa por cliente (linhas já somadas por cliente no mês). */
export function computeCommissions(rows: CommissionInputRow[]): { sellers: CommissionSeller[]; totalCents: number; totalLiters: number } {
  const map = new Map<string, CommissionSeller>();
  for (const r of rows) {
    let s = map.get(r.sellerId);
    if (!s) {
      s = { sellerId: r.sellerId, sellerName: r.sellerName, liters: 0, commissionCents: 0, customers: [] };
      map.set(r.sellerId, s);
    }
    const liters = Math.max(0, Math.round(r.liters));
    const rateCents = commissionRate(liters);
    const commissionCents = liters * rateCents;
    s.customers.push({
      customerId: r.customerId,
      customerName: r.customerName,
      liters,
      orders: r.orders,
      rateCents,
      commissionCents,
      litersToTier: Math.max(0, COMMISSION_RULE.tierMinLiters - liters),
    });
    s.liters += liters;
    s.commissionCents += commissionCents;
  }
  const sellers = [...map.values()].sort((a, b) => a.sellerName.localeCompare(b.sellerName, "pt-BR"));
  for (const s of sellers) s.customers.sort((a, b) => b.liters - a.liters || a.customerName.localeCompare(b.customerName, "pt-BR"));
  return {
    sellers,
    totalCents: sellers.reduce((a, s) => a + s.commissionCents, 0),
    totalLiters: sellers.reduce((a, s) => a + s.liters, 0),
  };
}

/** "2026-12" → { from: "2026-12-01", to: "2026-12-31" }. Inválido → null. */
export function monthRange(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12 || y < 2000 || y > 2100) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, "0")}` };
}

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export function monthLabel(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  return m ? `${MONTHS[Number(m[2]) - 1]} de ${m[1]}` : month;
}
