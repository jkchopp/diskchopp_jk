import type { Metadata } from "next";
import Link from "next/link";
import { formatDateBR } from "@/domain/dates";
import { formatBRL } from "@/domain/money";
import { PAYMENT_METHOD_LABEL, type PaymentMethod } from "@/domain/payments";
import { Badge, FilterBar, FilterField, inputCls, LinkButton, Money, PageHeader, Pagination, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { listPayments } from "@/server/services/finance";
import { periodFrom, qs } from "../../../_lib/period";

export const metadata: Metadata = { title: "Recebimentos" };

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; method?: string; page?: string }> }) {
  const ctx = await requirePageCtx("finance.view");
  const sp = await searchParams;
  const p = periodFrom(sp);
  const method = sp.method && sp.method in PAYMENT_METHOD_LABEL ? sp.method : undefined;
  const res = await listPayments(ctx, { ...p, method, page: Number(sp.page) || 1 });
  return (
    <>
      <PageHeader
        title="Recebimentos"
        subtitle="Base: data do recebimento, líquido de estornos (o estorno é um lançamento negativo que preserva o original)."
        actions={can(ctx, "finance.export") ? <LinkButton href={`/relatorios/export/recebimentos${qs({ from: p.from, to: p.to, method, format: "csv" })}`}>Exportar CSV</LinkButton> : null}
      />
      <FilterBar action="/financas/recebimentos">
        <FilterField label="De">
          <input type="date" name="from" defaultValue={p.from} className={inputCls} />
        </FilterField>
        <FilterField label="Até">
          <input type="date" name="to" defaultValue={p.to} className={inputCls} />
        </FilterField>
        <FilterField label="Forma">
          <select name="method" defaultValue={method ?? ""} className={inputCls}>
            <option value="">Todas</option>
            {Object.entries(PAYMENT_METHOD_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </FilterField>
      </FilterBar>
      <Table
        head={["Data", "Cliente", "Pedido", "Forma", "Conta", "Valor", "Obs."]}
        empty={!res.rows.length}
        foot={
          <tr className="font-semibold">
            <Td colSpan={5}>Total líquido ({res.total} lançamentos)</Td>
            <Td num>{formatBRL(res.netCents)}</Td>
            <Td />
          </tr>
        }
      >
        {res.rows.map((r) => (
          <tr key={r.p.id}>
            <Td>{formatDateBR(r.p.receivedOn)}</Td>
            <Td>{r.customerName}</Td>
            <Td>{r.p.orderId ? <Link href={`/pedidos/${r.p.orderId}`} className="underline">#{r.orderNumber}</Link> : "—"}</Td>
            <Td>
              {PAYMENT_METHOD_LABEL[r.p.method as PaymentMethod] ?? r.p.method}
              {r.p.installments && r.p.installments > 1 ? ` ${r.p.installments}x` : ""}
              {r.p.status === "reversal" ? <Badge tone="red">estorno</Badge> : null}
              {r.p.status === "reversed" ? <Badge tone="neutral">estornado</Badge> : null}
            </Td>
            <Td>{r.accountName}</Td>
            <Td num>
              <Money cents={r.p.amountCents} />
            </Td>
            <Td>{r.p.notes}</Td>
          </tr>
        ))}
      </Table>
      <Pagination page={res.page} pageSize={res.pageSize} total={res.total} basePath="/financas/recebimentos" params={{ from: p.from, to: p.to, method }} />
    </>
  );
}
