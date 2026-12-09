import type { Metadata } from "next";
import Link from "next/link";
import { formatDateBR } from "@/domain/dates";
import { formatBRL } from "@/domain/money";
import { CopyButton } from "@/components/forms";
import { Badge, FilterBar, FilterField, inputCls, LinkButton, Money, PageHeader, Pagination, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { receivables } from "@/server/services/finance";
import { qs } from "../../../_lib/period";

export const metadata: Metadata = { title: "Contas a receber" };

type SP = { from?: string; to?: string; base?: string; status?: string; kind?: string; boleto?: string; page?: string };
const KIND: Record<string, string> = { order: "Pedido", consignment: "Consignação", installment: "Parcela" };

export default async function ReceivablesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePageCtx("finance.view");
  const sp = await searchParams;
  const status = (["open", "overdue", "paid", "all"].includes(sp.status ?? "") ? sp.status : "open") as "open" | "overdue" | "paid" | "all";
  const base = sp.base === "competence" ? "competence" : "due";
  const res = await receivables(ctx, { from: sp.from || undefined, to: sp.to || undefined, dateBase: base, status, kind: sp.kind || undefined, page: Number(sp.page) || 1 });
  const rows = sp.boleto === "1" ? res.rows.filter((r) => r.boletoCode) : res.rows;
  return (
    <>
      <PageHeader
        title="Contas a receber"
        subtitle="Cobranças ativas com saldo derivado dos recebimentos alocados. Consignação: cobra apenas o consumido."
        actions={can(ctx, "finance.export") ? <LinkButton href={`/relatorios/export/receber${qs({ ...sp, format: "csv" })}`}>Exportar CSV</LinkButton> : null}
      />
      <FilterBar action="/financas/receber">
        <FilterField label="Situação">
          <select name="status" defaultValue={status} className={inputCls}>
            <option value="open">Em aberto</option>
            <option value="overdue">Vencidas</option>
            <option value="paid">Pagas</option>
            <option value="all">Todas</option>
          </select>
        </FilterField>
        <FilterField label="Base de data">
          <select name="base" defaultValue={base} className={inputCls}>
            <option value="due">Vencimento</option>
            <option value="competence">Competência</option>
          </select>
        </FilterField>
        <FilterField label="De">
          <input type="date" name="from" defaultValue={sp.from} className={inputCls} />
        </FilterField>
        <FilterField label="Até">
          <input type="date" name="to" defaultValue={sp.to} className={inputCls} />
        </FilterField>
        <FilterField label="Boleto">
          <select name="boleto" defaultValue={sp.boleto ?? ""} className={inputCls}>
            <option value="">Todos</option>
            <option value="1">Somente boletos</option>
          </select>
        </FilterField>
      </FilterBar>
      <Table
        head={["Vencimento", "Cliente", "Pedido", "Tipo", "Descrição", "Valor", "Recebido", "Em aberto"]}
        empty={!rows.length}
        foot={
          <tr className="font-semibold">
            <Td colSpan={5}>Totais do filtro ({res.total})</Td>
            <Td num>{formatBRL(res.amountCents)}</Td>
            <Td num>{formatBRL(res.paidCents)}</Td>
            <Td num>{formatBRL(res.openCents)}</Td>
          </tr>
        }
      >
        {rows.map((r) => (
          <tr key={r.id} className={r.overdue ? "bg-red-50 dark:bg-red-950/30" : undefined}>
            <Td>
              {formatDateBR(r.dueDate)} {r.overdue ? <Badge tone="red">vencida</Badge> : null}
            </Td>
            <Td>{r.customerName}</Td>
            <Td>{r.orderId ? <Link href={`/pedidos/${r.orderId}`} className="underline">#{r.orderNumber}</Link> : "—"}</Td>
            <Td>{KIND[r.kind] ?? r.kind}</Td>
            <Td>
              {r.description}
              {r.boletoCode ? (
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-mono break-all">{r.boletoCode}</span> <CopyButton value={r.boletoCode} label="Copiar linha" />
                </div>
              ) : null}
            </Td>
            <Td num>
              <Money cents={r.amountCents} />
            </Td>
            <Td num>
              <Money cents={r.paidCents} />
            </Td>
            <Td num>
              <Money cents={r.openCents} />
            </Td>
          </tr>
        ))}
      </Table>
      <Pagination page={res.page} pageSize={res.pageSize} total={res.total} basePath="/financas/receber" params={{ ...sp, page: undefined }} />
    </>
  );
}
