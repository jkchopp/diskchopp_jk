import type { Metadata } from "next";
import Link from "next/link";
import { formatDateBR } from "@/domain/dates";
import { formatBRL } from "@/domain/money";
import { Alert, Card, FilterBar, FilterField, inputCls, PageHeader, Stat } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { dashboard } from "@/server/services/metrics";
import { periodFrom, qs } from "../../_lib/period";

export const metadata: Metadata = { title: "Dashboard" };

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

      <h2 className="mb-2 text-sm font-semibold text-stone-600 uppercase dark:text-stone-400">Vendas</h2>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Pedidos válidos" value={d.sales.count} hint={d.basis.sales} href={`/pedidos${qs({ from: p.from, to: p.to, status: "valid" })}`} />
        <Stat label="Valor vendido" value={formatBRL(d.sales.valueCents)} hint="Total devido dos pedidos (sem potencial consignado)" href={`/relatorios/vendas${period}`} />
        <Stat label="Ticket médio" value={formatBRL(d.sales.ticketCents)} hint="Valor vendido ÷ pedidos válidos" href={`/relatorios/vendas${period}&groupBy=customer`} />
        <Stat label="Litros vendidos" value={`${d.sales.litersSold.toLocaleString("pt-BR")} L`} hint="Itens em modalidade venda" href={`/relatorios/vendas${period}&groupBy=brand`} />
      </div>

      {d.finance ? (
        <>
          <h2 className="mb-2 text-sm font-semibold text-stone-600 uppercase dark:text-stone-400">Financeiro</h2>
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Receita reconhecida" value={formatBRL(d.finance.revenueCents)} hint={d.basis.revenue} href={`/financas/receitas${period}`} />
            <Stat label="Custo reconhecido" value={formatBRL(d.finance.cogsCents)} hint={`${d.basis.cogs}${d.finance.marginBps !== null ? ` · margem ${(d.finance.marginBps / 100).toFixed(1).replace(".", ",")}%` : ""}`} href={`/financas/receitas${period}`} />
            <Stat label="Recebido" value={formatBRL(d.finance.cashCents)} hint={d.basis.cash} href={`/financas/recebimentos${period}`} />
            <Stat label="A receber" value={formatBRL(d.finance.receivableCents)} hint={`${d.basis.receivable} · vencido ${formatBRL(d.finance.overdueCents)}`} href="/financas/receber" />
            <Stat label="Despesas" value={formatBRL(d.finance.expensesCents)} hint={d.basis.expenses} href={`/financas/despesas${period}`} />
            <Stat label="Boletos em aberto" value={`${d.boletos.count} · ${formatBRL(d.boletos.openCents)}`} hint="Posição atual" href="/financas/receber?boleto=1" />
          </div>
        </>
      ) : null}

      <h2 className="mb-2 text-sm font-semibold text-stone-600 uppercase dark:text-stone-400">Operação</h2>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Entregas hoje" value={d.ops.deliveriesToday} hint={`Recolhas: ${d.ops.pickupsToday} · concluídas: ${d.ops.doneToday}`} href="/agenda?view=day" />
        <Stat label="Consignação pendente" value={`${d.consignment.barrels} barril(is)`} hint={`${d.consignment.lines} linha(s) · potencial ${formatBRL(d.consignment.potentialCents)} (não é valor devido)`} href="/pedidos/consignacoes" />
        <Stat label="Estoque negativo" value={d.negativeStock.length} hint="Itens a regularizar por entrada ou ajuste" href="/estoque?negativo=1" />
        <Stat label="Equipamentos atrasados" value={d.overdueEquipment.length} hint="Retorno previsto vencido" href="/equipamentos?atrasados=1" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Eventos dos próximos 7 dias">
          {d.upcoming.length ? (
            <ul className="divide-y divide-stone-100 text-sm dark:divide-stone-800">
              {d.upcoming.map((u) => (
                <li key={u.id} className="flex justify-between gap-2 py-2">
                  <Link href={`/pedidos/${u.id}`} className="font-medium text-brand-800 hover:underline dark:text-brand-200">
                    #{u.number} · {u.customerName}
                  </Link>
                  <span className="text-stone-500">
                    {formatDateBR(u.eventDate)} {u.eventLocation ? `· ${u.eventLocation}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-stone-500">Sem eventos na próxima semana.</p>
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
            {!d.negativeStock.length && !d.overdueEquipment.length ? <p className="text-sm text-stone-500">Nenhuma pendência crítica.</p> : null}
          </div>
        </Card>
      </div>
    </>
  );
}
