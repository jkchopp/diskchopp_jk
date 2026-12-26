import type { Metadata } from "next";
import Link from "next/link";
import { LinkButton, PageHeader, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { REPORTS, runReport, visibleReports } from "@/server/reports/registry";
import { formatCell } from "@/server/reports/render";
import { listSellers } from "@/server/services/sellers";
import { todayISO } from "@/domain/dates";
import { periodFrom, qs } from "../../_lib/period";

export const metadata: Metadata = { title: "Relatórios" };

type SP = { r?: string; from?: string; to?: string; group?: string; kind?: string; status?: string; todas?: string; mes?: string; vendedor?: string };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePageCtx(["reports.view", "finance.view", "stock.view"]);
  const sp = await searchParams;
  const list = visibleReports(ctx);
  const key = sp.r && REPORTS[sp.r] && list.some((l) => l.key === sp.r) ? sp.r : list[0]?.key;
  const p = periodFrom(sp);
  const params = { ...sp, from: p.from, to: p.to, r: undefined };
  const data = key ? await runReport(ctx, key, params as Record<string, string | undefined>, "view") : null;
  const canExport = list.find((l) => l.key === key)?.canExport;
  const sellerList = key === "comissoes" ? await listSellers(ctx) : [];
  const usesPeriod = key && ["vendas", "recebimentos", "despesas", "margem"].includes(key);
  return (
    <>
      <PageHeader
        title="Relatórios"
        subtitle="Mesmas definições do Dashboard. Colunas de custo, margem e valor patrimonial aparecem apenas para perfis autorizados — também nas exportações."
        actions={
          data && canExport ? (
            <>
              <LinkButton href={`/relatorios/export/${key}${qs({ ...params, format: "csv" })}`} prefetch={false}>
                Exportar CSV
              </LinkButton>
              <LinkButton href={`/relatorios/export/${key}${qs({ ...params, format: "pdf" })}`} prefetch={false}>
                Exportar PDF
              </LinkButton>
            </>
          ) : null
        }
      />
      <nav className="no-print mb-4 flex flex-wrap gap-2" aria-label="Relatórios">
        {list.map((l) => (
          <Link key={l.key} href={`/relatorios?r=${l.key}`} aria-current={l.key === key ? "page" : undefined} className={`rounded px-3 py-1 text-sm ${l.key === key ? "bg-brand-700 text-white" : "border border-stone-300 dark:border-stone-700"}`}>
            {l.title}
          </Link>
        ))}
      </nav>
      {key ? (
        <form method="get" className="no-print mb-4 flex flex-wrap items-end gap-2 text-sm">
          <input type="hidden" name="r" value={key} />
          {usesPeriod ? (
            <>
              <label className="flex flex-col">
                De <input type="date" name="from" defaultValue={p.from} className="rounded border px-2 py-1 dark:bg-stone-900" />
              </label>
              <label className="flex flex-col">
                Até <input type="date" name="to" defaultValue={p.to} className="rounded border px-2 py-1 dark:bg-stone-900" />
              </label>
            </>
          ) : null}
          {key === "vendas" ? (
            <>
              <label className="flex flex-col">
                Agrupar por
                <select name="group" defaultValue={sp.group ?? "customer"} className="rounded border px-2 py-1 dark:bg-stone-900">
                  <option value="customer">Cliente</option>
                  <option value="brand">Marca</option>
                  <option value="kind">Tipo de cliente</option>
                  <option value="day">Dia</option>
                </select>
              </label>
              <label className="flex flex-col">
                Tipo de cliente
                <select name="kind" defaultValue={sp.kind ?? ""} className="rounded border px-2 py-1 dark:bg-stone-900">
                  <option value="">Todos</option>
                  <option value="fixed">Ponto fixo</option>
                  <option value="event">Eventual</option>
                </select>
              </label>
            </>
          ) : null}
          {key === "comissoes" ? (
            <>
              <label className="flex flex-col">
                Mês
                <input type="month" name="mes" defaultValue={sp.mes && /^\d{4}-\d{2}$/.test(sp.mes) ? sp.mes : todayISO().slice(0, 7)} className="rounded border px-2 py-1 dark:bg-stone-900" />
              </label>
              <label className="flex flex-col">
                Vendedor
                <select name="vendedor" defaultValue={sp.vendedor ?? ""} className="rounded border px-2 py-1 dark:bg-stone-900">
                  <option value="">Todos</option>
                  {sellerList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.active ? "" : " (inativo)"}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : null}
          {key === "receber" ? (
            <label className="flex flex-col">
              Situação
              <select name="status" defaultValue={sp.status ?? "open"} className="rounded border px-2 py-1 dark:bg-stone-900">
                <option value="open">Em aberto</option>
                <option value="overdue">Vencidas</option>
                <option value="paid">Pagas</option>
                <option value="all">Todas</option>
              </select>
            </label>
          ) : null}
          {key === "consignacoes" ? (
            <label className="flex items-center gap-1">
              <input type="checkbox" name="todas" value="1" defaultChecked={sp.todas === "1"} /> incluir encerradas
            </label>
          ) : null}
          <button className="rounded border px-3 py-1">Atualizar</button>
        </form>
      ) : null}
      {data ? (
        <>
          <p className="mb-2 text-xs text-stone-500">Base: {data.basis}</p>
          <Table
            head={data.columns.map((c) => c.label)}
            empty={!data.rows.length}
            foot={
              data.totals && Object.keys(data.totals).length ? (
                <tr className="font-semibold">
                  {data.columns.map((c, i) => (
                    <Td key={c.key} num={c.kind === "money" || c.kind === "int"}>
                      {i === 0 ? "Totais" : data.totals![c.key] !== undefined ? formatCell(c, data.totals![c.key]) : ""}
                    </Td>
                  ))}
                </tr>
              ) : (
                <tr className="font-semibold">
                  {data.columns.map((c, i) => (
                    <Td key={c.key} num={c.kind === "money" || c.kind === "int"}>
                      {i === 0 ? `${data.rows.length} linha(s)` : c.kind === "money" ? formatCell(c, data.rows.reduce((a, r) => a + Number(r[c.key] ?? 0), 0)) : ""}
                    </Td>
                  ))}
                </tr>
              )
            }
          >
            {data.rows.map((r, i) => (
              <tr key={i}>
                {data.columns.map((c) => (
                  <Td key={c.key} num={c.kind === "money" || c.kind === "int"}>
                    {formatCell(c, r[c.key])}
                  </Td>
                ))}
              </tr>
            ))}
          </Table>
        </>
      ) : (
        <p>Nenhum relatório disponível para o seu perfil.</p>
      )}
    </>
  );
}
