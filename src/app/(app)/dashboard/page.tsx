import type { Metadata } from "next";
import Link from "next/link";
import { addDays, diffDays, formatDateBR } from "@/domain/dates";
import { AreaChart, type ChartPoint } from "@/components/charts";
import { formatBRL } from "@/domain/money";
import { Alert, Card, FilterBar, FilterField, inputCls, PageHeader, Stat } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { dashboard } from "@/server/services/metrics";
import { periodFrom, qs } from "../../_lib/period";

export const metadata: Metadata = { title: "Dashboard" };

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** Preenche os dias sem venda; períodos longos (> 62 dias) viram série mensal. */
function salesSeries(from: string, to: string, rows: { day: string; valueCents: number }[]): ChartPoint[] {
  const byDay = new Map(rows.map((r) => [r.day, r.valueCents]));
  const days = Math.min(diffDays(from, to), 731);
  if (days <= 62) {
    return Array.from({ length: days + 1 }, (_, i) => {
      const d = addDays(from, i);
      return { label: `${d.slice(8, 10)}/${d.slice(5, 7)}`, value: (byDay.get(d) ?? 0) / 100 };
    });
  }
  const months = new Map<string, number>();
  for (let i = 0; i <= days; i++) {
    const d = addDays(from, i);
    const k = d.slice(0, 7);
    months.set(k, (months.get(k) ?? 0) + (byDay.get(d) ?? 0) / 100);
  }
  return [...months].map(([k, v]) => ({ label: `${MONTHS[Number(k.slice(5, 7)) - 1]}/${k.slice(2, 4)}`, value: v }));
}

const brlShort = (v: number) => (v >= 1000 ? `R$ ${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : `R$ ${Math.round(v).toLocaleString("pt-BR")}`);

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="nav-section mb-1 px-0">{children}</h2>;
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await requirePageCtx("dashboard.view");
  const p = periodFrom(await searchParams);
  const d = await dashboard(ctx, p);
  const period = qs({ from: p.from, to: p.to });
  return (
    <>
      <PageHeader title="Dashboard" subtitle={`Período: ${formatDateBR(p.from)} a ${formatDateBR(p.to)}. Cada indicador informa sua base de datas e abre a lista que o explica.`} />
      <FilterBar action="/dashboard">
        <FilterField label="De">
          <input type="date" name="from" defaultValue={p.from} className={inputCls} />
        </FilterField>
        <FilterField label="Até">
          <input type="date" name="to" defaultValue={p.to} className={inputCls} />
        </FilterField>
      </FilterBar>

      <SectionTitle>Vendas</SectionTitle>
      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Pedidos válidos" value={d.sales.count} hint={d.basis.sales} href={`/pedidos${qs({ from: p.from, to: p.to, status: "valid" })}`} />
        <Stat label="Valor vendido" value={formatBRL(d.sales.valueCents)} hint="Total devido dos pedidos (sem potencial consignado)" href={`/relatorios/vendas${period}`} />
        <Stat label="Ticket médio" value={formatBRL(d.sales.ticketCents)} hint="Valor vendido ÷ pedidos válidos" href={`/relatorios/vendas${period}&groupBy=customer`} />
        <Stat label="Litros vendidos" value={`${d.sales.litersSold.toLocaleString("pt-BR")} L`} hint="Itens em modalidade venda" href={`/relatorios/vendas${period}&groupBy=brand`} />
      </div>

      <Card
        className="mb-6"
        title="Vendas no período"
        actions={
          <Link href={`/relatorios/vendas${period}`} className="text-sm font-semibold text-brand-700 hover:underline dark:text-brand-400">
            Ver relatório
          </Link>
        }
      >
        <p className="-mt-3 mb-4 text-xs text-stone-500 dark:text-stone-400">{d.basis.sales}</p>
        <AreaChart title="Valor vendido por período" points={salesSeries(p.from, p.to, d.salesDaily)} format={brlShort} />
      </Card>

      {d.finance ? (
        <>
          <SectionTitle>Financeiro</SectionTitle>
          <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-3">
            <Stat label="Receita reconhecida" value={formatBRL(d.finance.revenueCents)} hint={d.basis.revenue} href={`/financas/receitas${period}`} />
            <Stat label="Custo reconhecido" value={formatBRL(d.finance.cogsCents)} hint={`${d.basis.cogs}${d.finance.marginBps !== null ? ` · margem ${(d.finance.marginBps / 100).toFixed(1).replace(".", ",")}%` : ""}`} href={`/financas/receitas${period}`} />
            <Stat label="Recebido" value={formatBRL(d.finance.cashCents)} hint={d.basis.cash} href={`/financas/recebimentos${period}`} />
            <Stat label="A receber" value={formatBRL(d.finance.receivableCents)} hint={`${d.basis.receivable} · vencido ${formatBRL(d.finance.overdueCents)}`} href="/financas/receber" />
            <Stat label="Despesas" value={formatBRL(d.finance.expensesCents)} hint={d.basis.expenses} href={`/financas/despesas${period}`} />
            <Stat label="Boletos em aberto" value={`${d.boletos.count} · ${formatBRL(d.boletos.openCents)}`} hint="Posição atual" href="/financas/receber?boleto=1" />
          </div>
        </>
      ) : null}

      <SectionTitle>Operação</SectionTitle>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Entregas hoje" value={d.ops.deliveriesToday} hint={`Recolhas: ${d.ops.pickupsToday} · concluídas: ${d.ops.doneToday}`} href="/agenda?view=day" />
        <Stat label="Consignação pendente" value={`${d.consignment.barrels} barril(is)`} hint={`${d.consignment.lines} linha(s) · potencial ${formatBRL(d.consignment.potentialCents)} (não é valor devido)`} href="/pedidos/consignacoes" />
        <Stat label="Estoque negativo" value={d.negativeStock.length} hint="Itens a regularizar por entrada ou ajuste" href="/estoque?negativo=1" />
        <Stat label="Equipamentos atrasados" value={d.overdueEquipment.length} hint="Retorno previsto vencido" href="/equipamentos?atrasados=1" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Eventos dos próximos 7 dias">
          {d.upcoming.length ? (
            <ul className="divide-y divide-stone-100 text-sm dark:divide-white/[0.06]">
              {d.upcoming.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 py-3">
                  <Link href={`/pedidos/${u.id}`} className="font-semibold hover:text-brand-700 dark:hover:text-brand-400">
                    #{u.number} · {u.customerName}
                  </Link>
                  <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs text-stone-600 dark:bg-white/[0.06] dark:text-stone-300">
                    {formatDateBR(u.eventDate)} {u.eventLocation ? `· ${u.eventLocation}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-stone-500 dark:text-stone-400">Sem eventos na próxima semana.</p>
          )}
        </Card>
        <Card title="Pendências">
          <div className="space-y-2">
            {d.negativeStock.map((b) => (
              <Alert key={b.variantId} tone="red">
                Estoque negativo: {b.brand} {b.productName} {b.liters} L — físico {b.physical}, disponível {b.available}.
              </Alert>
            ))}
            {d.overdueEquipment.map((e) => (
              <Alert key={e.id}>
                {e.code} {e.name} com {e.customerName ?? "cliente"} — retorno previsto {formatDateBR(e.expectedReturnDate)}.
              </Alert>
            ))}
            {!d.negativeStock.length && !d.overdueEquipment.length ? <p className="text-sm text-stone-500 dark:text-stone-400">Nenhuma pendência crítica.</p> : null}
          </div>
        </Card>
      </div>
    </>
  );
}
