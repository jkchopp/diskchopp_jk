import "server-only";
import { isISODate, todayISO } from "@/domain/dates";
import type { Permission } from "@/domain/permissions";
import { PAYMENT_METHOD_LABEL, type PaymentMethod } from "@/domain/payments";
import { can, canAny, type Ctx } from "../context";
import { ForbiddenError, NotFoundError } from "../errors";
import { listConsignments } from "../services/consignment";
import { listExpenses, listPayments, receivables, revenueAndCogs } from "../services/finance";
import { countsReport, equipmentAtCustomersReport, salesReport } from "../services/metrics";
import { stockBalances } from "../services/stock";
import { commissionReport } from "../services/sellers";
import { COMMISSION_RULE_TEXT, monthLabel, monthRange } from "@/domain/commission";

export type ColKind = "text" | "int" | "money" | "date" | "datetime";
export interface Column {
  key: string;
  label: string;
  kind?: ColKind;
  /** Coluna restrita: removida quando o perfil não tem a permissão. */
  perm?: Permission;
}
export interface ReportData {
  title: string;
  basis: string;
  columns: Column[];
  rows: Record<string, string | number | null>[];
  totals?: Record<string, number>;
}
type Params = Record<string, string | undefined>;

interface ReportDef {
  title: string;
  view: Permission[];
  export: Permission;
  run: (ctx: Ctx, p: Params) => Promise<Omit<ReportData, "title">>;
}

function period(p: Params) {
  const today = todayISO();
  const from = p.from && isISODate(p.from) ? p.from : `${today.slice(0, 8)}01`;
  const to = p.to && isISODate(p.to) ? p.to : today;
  return from <= to ? { from, to } : { from: to, to: from };
}
const MAX = 5000;

export const REPORTS: Record<string, ReportDef> = {
  vendas: {
    title: "Vendas",
    view: ["reports.view"],
    export: "reports.export",
    async run(ctx, p) {
      const groupBy = (["customer", "brand", "kind", "day"].includes(p.group ?? "") ? p.group : "customer") as "customer" | "brand" | "kind" | "day";
      const pr = period(p);
      const kind = p.kind === "fixed" || p.kind === "event" ? p.kind : undefined;
      const rows = await salesReport(ctx, { ...pr, groupBy, customerKind: kind });
      const label = { customer: "Cliente", brand: "Marca", kind: "Tipo de cliente", day: "Dia" }[groupBy];
      return {
        basis: `Data do pedido ${pr.from} a ${pr.to} · pedidos confirmados, expedidos, entregues ou encerrados · mesma definição do Dashboard`,
        columns: [
          { key: "key", label, kind: groupBy === "day" ? "date" : "text" },
          { key: "orders", label: "Pedidos", kind: "int" },
          { key: "liters", label: "Litros vendidos", kind: "int" },
          { key: "valueCents", label: groupBy === "brand" ? "Valor de venda" : "Valor devido", kind: "money" },
          { key: "potentialCents", label: "Potencial consignado", kind: "money" },
        ],
        rows: rows.map((r) => ({ ...r, key: groupBy === "kind" ? (r.key === "fixed" ? "Ponto fixo" : "Eventual") : r.key })),
      };
    },
  },
  comissoes: {
    title: "Comissões de vendedores",
    view: ["reports.view"],
    export: "reports.export",
    async run(ctx, p) {
      const month = p.mes && monthRange(p.mes) ? p.mes : todayISO().slice(0, 7);
      const sellerId = p.vendedor && /^[0-9a-f-]{36}$/i.test(p.vendedor) ? p.vendedor : null;
      const r = await commissionReport(ctx, month, sellerId);
      const rows: Record<string, string | number | null>[] = [];
      for (const s of r.sellers) {
        for (const c of s.customers) {
          rows.push({
            seller: s.sellerName,
            customer: c.customerName,
            orders: c.orders,
            liters: c.liters,
            rateCents: c.rateCents,
            commissionCents: c.commissionCents,
            tier: c.litersToTier ? `faltam ${c.litersToTier} L p/ R$ 2,00` : "faixa de 200 L atingida",
          });
        }
        if (r.sellers.length > 1 || s.customers.length > 1) {
          rows.push({ seller: s.sellerName, customer: "Total do vendedor", orders: null, liters: s.liters, rateCents: null, commissionCents: s.commissionCents, tier: `${s.customers.length} cliente(s)` });
        }
      }
      return {
        basis: `Pedidos de ${monthLabel(month)} (data do pedido) · confirmados, expedidos, entregues ou encerrados · litros vendidos + consignado consumido, sem bonificação · regra: ${COMMISSION_RULE_TEXT}`,
        columns: [
          { key: "seller", label: "Vendedor" },
          { key: "customer", label: "Cliente" },
          { key: "orders", label: "Pedidos", kind: "int" },
          { key: "liters", label: "Litros no mês", kind: "int" },
          { key: "rateCents", label: "Valor por litro", kind: "money" },
          { key: "commissionCents", label: "Comissão", kind: "money" },
          { key: "tier", label: "Faixa" },
        ],
        rows,
        totals: { liters: r.totalLiters, commissionCents: r.totalCents },
      };
    },
  },
  receber: {
    title: "Contas a receber",
    view: ["finance.view"],
    export: "finance.export",
    async run(ctx, p) {
      const status = (["open", "overdue", "paid", "all"].includes(p.status ?? "") ? p.status : "open") as "open" | "overdue" | "paid" | "all";
      const res = await receivables(ctx, { from: p.from || undefined, to: p.to || undefined, dateBase: p.base === "competence" ? "competence" : "due", status, page: 1 });
      const all = [...res.rows];
      for (let page = 2; all.length < Math.min(res.total, MAX); page++) {
        const more = await receivables(ctx, { from: p.from || undefined, to: p.to || undefined, dateBase: p.base === "competence" ? "competence" : "due", status, page });
        if (!more.rows.length) break;
        all.push(...more.rows);
      }
      const rows = p.boleto === "1" ? all.filter((r) => r.boletoCode) : all;
      return {
        basis: `Posição atual · base ${p.base === "competence" ? "competência" : "vencimento"} · situação ${status}`,
        columns: [
          { key: "dueDate", label: "Vencimento", kind: "date" },
          { key: "customerName", label: "Cliente" },
          { key: "orderNumber", label: "Pedido", kind: "int" },
          { key: "description", label: "Descrição" },
          { key: "boletoCode", label: "Linha digitável" },
          { key: "amountCents", label: "Valor", kind: "money" },
          { key: "paidCents", label: "Recebido", kind: "money" },
          { key: "openCents", label: "Em aberto", kind: "money" },
        ],
        rows: rows.map((r) => ({ dueDate: r.dueDate, customerName: r.customerName, orderNumber: r.orderNumber, description: r.description, boletoCode: r.boletoCode, amountCents: r.amountCents, paidCents: r.paidCents, openCents: r.openCents })),
        totals: { amountCents: res.amountCents, paidCents: res.paidCents, openCents: res.openCents },
      };
    },
  },
  recebimentos: {
    title: "Recebimentos",
    view: ["finance.view"],
    export: "finance.export",
    async run(ctx, p) {
      const pr = period(p);
      const method = p.method && p.method in PAYMENT_METHOD_LABEL ? p.method : undefined;
      const all = [];
      let net = 0;
      for (let page = 1; all.length < MAX; page++) {
        const r = await listPayments(ctx, { ...pr, method, page });
        net = r.netCents;
        all.push(...r.rows);
        if (all.length >= r.total || !r.rows.length) break;
      }
      return {
        basis: `Data do recebimento ${pr.from} a ${pr.to} · líquido de estornos`,
        columns: [
          { key: "receivedOn", label: "Data", kind: "date" },
          { key: "customerName", label: "Cliente" },
          { key: "orderNumber", label: "Pedido", kind: "int" },
          { key: "method", label: "Forma" },
          { key: "accountName", label: "Conta" },
          { key: "status", label: "Situação" },
          { key: "amountCents", label: "Valor", kind: "money" },
        ],
        rows: all.map((r) => ({ receivedOn: r.p.receivedOn, customerName: r.customerName, orderNumber: r.orderNumber, method: PAYMENT_METHOD_LABEL[r.p.method as PaymentMethod] ?? r.p.method, accountName: r.accountName, status: r.p.status === "reversal" ? "Estorno" : r.p.status === "reversed" ? "Estornado" : "Válido", amountCents: r.p.amountCents })),
        totals: { amountCents: net },
      };
    },
  },
  despesas: {
    title: "Despesas",
    view: ["finance.view"],
    export: "finance.export",
    async run(ctx, p) {
      const pr = period(p);
      const r = await listExpenses(ctx, { ...pr, dateBase: "competence", page: 1 });
      const all = [...r.rows];
      for (let page = 2; all.length < Math.min(r.total, MAX); page++) {
        const more = await listExpenses(ctx, { ...pr, dateBase: "competence", page });
        if (!more.rows.length) break;
        all.push(...more.rows);
      }
      return {
        basis: `Competência ${pr.from} a ${pr.to} · total exclui canceladas`,
        columns: [
          { key: "competenceDate", label: "Competência", kind: "date" },
          { key: "dueDate", label: "Vencimento", kind: "date" },
          { key: "description", label: "Descrição" },
          { key: "category", label: "Categoria" },
          { key: "status", label: "Situação" },
          { key: "amountCents", label: "Valor", kind: "money" },
        ],
        rows: all.map((x) => ({ competenceDate: x.e.competenceDate, dueDate: x.e.dueDate, description: x.e.description, category: x.categoryName, status: x.e.status === "paid" ? "Paga" : x.e.status === "cancelled" ? "Cancelada" : "Em aberto", amountCents: x.e.amountCents })),
        totals: { amountCents: r.amountCents },
      };
    },
  },
  margem: {
    title: "Receita, custo e margem por pedido",
    view: ["finance.view"],
    export: "finance.export",
    async run(ctx, p) {
      const pr = period(p);
      const d = await revenueAndCogs(ctx, pr);
      return {
        basis: `Data de reconhecimento ${pr.from} a ${pr.to} · venda/serviços na expedição, consignado no consumo`,
        columns: [
          { key: "number", label: "Pedido", kind: "int" },
          { key: "customer", label: "Cliente" },
          { key: "revenue", label: "Receita", kind: "money" },
          { key: "cogs", label: "Custo", kind: "money", perm: "orders.view_costs" },
          { key: "gross", label: "Lucro bruto", kind: "money", perm: "orders.view_costs" },
        ],
        rows: d.byOrder.map((o) => ({ number: o.number, customer: o.customer, revenue: o.revenue, cogs: o.cogs, gross: o.revenue - o.cogs })),
        totals: { revenue: d.revenueCents, cogs: d.cogsCents, gross: d.grossCents },
      };
    },
  },
  estoque: {
    title: "Saldos de estoque",
    view: ["stock.view"],
    export: "reports.export",
    async run(ctx) {
      const rows = await stockBalances(ctx);
      return {
        basis: `Posição atual derivada do livro de movimentações (${todayISO()})`,
        columns: [
          { key: "product", label: "Produto" },
          { key: "liters", label: "Litragem", kind: "int" },
          { key: "physical", label: "Físico", kind: "int" },
          { key: "reserved", label: "Reservado", kind: "int" },
          { key: "available", label: "Disponível", kind: "int" },
          { key: "atCustomers", label: "Em consignação", kind: "int" },
        ],
        rows: rows.map((b) => ({ product: `${b.brand} ${b.productName}`, liters: b.liters, physical: b.physical, reserved: b.reserved, available: b.available, atCustomers: b.atCustomers })),
      };
    },
  },
  contagens: {
    title: "Contagens de estoque",
    view: ["reports.view"],
    export: "reports.export",
    async run(ctx) {
      const rows = await countsReport(ctx);
      return {
        basis: "Todas as contagens; ajuste líquido = soma de (contado − referência no corte) das aprovadas",
        columns: [
          { key: "number", label: "Nº", kind: "int" },
          { key: "cutoffAt", label: "Corte", kind: "datetime" },
          { key: "status", label: "Status" },
          { key: "lines", label: "Itens", kind: "int" },
          { key: "divergent", label: "Divergentes", kind: "int" },
          { key: "netAdjustment", label: "Ajuste líquido", kind: "int" },
        ],
        rows: rows.map((r) => ({ ...r, cutoffAt: r.cutoffAt.toISOString(), approvedAt: r.approvedAt?.toISOString() ?? null })),
      };
    },
  },
  equipamentos: {
    title: "Equipamentos com clientes",
    view: ["reports.view"],
    export: "reports.export",
    async run(ctx) {
      const rows = await equipmentAtCustomersReport(ctx);
      return {
        basis: "Posição atual · equipamentos em evento ou fixados em cliente",
        columns: [
          { key: "code", label: "Código" },
          { key: "name", label: "Equipamento" },
          { key: "customerName", label: "Cliente" },
          { key: "since", label: "Desde", kind: "datetime" },
          { key: "expectedReturnDate", label: "Previsão de retirada", kind: "date" },
          { key: "internalValueCents", label: "Valor patrimonial", kind: "money", perm: "orders.view_costs" },
        ],
        rows: rows.map((r) => ({ ...r, since: r.since?.toISOString() ?? null })),
      };
    },
  },
  consignacoes: {
    title: "Consignações",
    view: ["orders.view"],
    export: "reports.export",
    async run(ctx, p) {
      const rows = await listConsignments(ctx, { onlyOpen: p.todas !== "1" });
      return {
        basis: "Posição atual · potencial = barris pendentes × valor unitário (não é receita)",
        columns: [
          { key: "orderNumber", label: "Pedido", kind: "int" },
          { key: "customerName", label: "Cliente" },
          { key: "product", label: "Produto" },
          { key: "liters", label: "Litragem", kind: "int" },
          { key: "delivered", label: "Entregue", kind: "int" },
          { key: "consumed", label: "Consumido", kind: "int" },
          { key: "pending", label: "Pendente", kind: "int" },
          { key: "potentialCents", label: "Potencial", kind: "money" },
          { key: "chargedCents", label: "Cobrado", kind: "money", perm: "finance.view" },
          { key: "paidCents", label: "Pago", kind: "money", perm: "finance.view" },
        ],
        rows: rows.map((r) => ({ orderNumber: r.orderNumber, customerName: r.customerName, product: r.product, liters: r.liters, delivered: r.delivered, consumed: r.consumed, pending: r.pending, potentialCents: r.potentialCents, chargedCents: r.chargedCents, paidCents: r.paidCents })),
      };
    },
  },
};

/** Executa o relatório aplicando permissão de leitura e restrição de colunas por perfil. */
export async function runReport(ctx: Ctx, key: string, params: Params, mode: "view" | "export"): Promise<ReportData> {
  const def = REPORTS[key];
  if (!def) throw new NotFoundError("Relatório não encontrado");
  if (!canAny(ctx, def.view)) throw new ForbiddenError();
  if (mode === "export" && !can(ctx, def.export)) throw new ForbiddenError("Seu perfil não pode exportar este relatório.");
  const data = await def.run(ctx, params);
  const columns = data.columns.filter((c) => !c.perm || can(ctx, c.perm));
  const keys = new Set(columns.map((c) => c.key));
  const rows = data.rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => keys.has(k))));
  const totals = data.totals ? Object.fromEntries(Object.entries(data.totals).filter(([k]) => keys.has(k))) : undefined;
  return { title: def.title, basis: data.basis, columns, rows, totals };
}

export function visibleReports(ctx: Ctx) {
  return Object.entries(REPORTS)
    .filter(([, d]) => canAny(ctx, d.view))
    .map(([key, d]) => ({ key, title: d.title, canExport: can(ctx, d.export) }));
}
