import type { Metadata } from "next";
import Link from "next/link";
import { bpsToPercentLabel, formatBRL } from "@/domain/money";
import { FilterBar, FilterField, inputCls, Money, PageHeader, Stat, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { METRIC_BASIS } from "@/server/services/metrics";
import { revenueAndCogs } from "@/server/services/finance";
import { periodFrom } from "../../../_lib/period";

export const metadata: Metadata = { title: "Receita e custo" };

const REV: Record<string, string> = { sale: "Venda", consignment: "Consignado consumido", service: "Serviços técnicos", fee: "Frete/taxas", discount: "Descontos", reversal: "Estornos de receita" };
const COGS: Record<string, string> = { sale: "Venda", consignment: "Consignado consumido", bonus: "Bonificação", reversal: "Estornos de custo" };

export default async function RevenuePage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await requirePageCtx("finance.view");
  const p = periodFrom(await searchParams);
  const d = await revenueAndCogs(ctx, p);
  const marginBps = d.revenueCents > 0 ? Math.round((d.grossCents * 10000) / d.revenueCents) : null;
  return (
    <>
      <PageHeader title="Receita reconhecida e custo da venda" subtitle={`Receita: ${METRIC_BASIS.revenue}. Custo: ${METRIC_BASIS.cogs}. Equipamentos não geram receita.`} />
      <FilterBar action="/financas/receitas">
        <FilterField label="De">
          <input type="date" name="from" defaultValue={p.from} className={inputCls} />
        </FilterField>
        <FilterField label="Até">
          <input type="date" name="to" defaultValue={p.to} className={inputCls} />
        </FilterField>
      </FilterBar>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Receita" value={formatBRL(d.revenueCents)} />
        <Stat label="Custo da venda" value={formatBRL(d.cogsCents)} />
        <Stat label="Lucro bruto" value={formatBRL(d.grossCents)} />
        <Stat label="Margem bruta" value={bpsToPercentLabel(marginBps)} />
      </div>
      <div className="mb-4 grid gap-4 md:grid-cols-2">
        <Table head={["Receita por tipo", "Valor"]} empty={!d.revenue.length}>
          {d.revenue.map((r) => (
            <tr key={r.kind}>
              <Td>{REV[r.kind] ?? r.kind}</Td>
              <Td num>
                <Money cents={r.n} />
              </Td>
            </tr>
          ))}
        </Table>
        <Table head={["Custo por tipo", "Litros", "Valor"]} empty={!d.cogs.length}>
          {d.cogs.map((r) => (
            <tr key={r.kind}>
              <Td>{COGS[r.kind] ?? r.kind}</Td>
              <Td num>{r.liters} L</Td>
              <Td num>
                <Money cents={r.n} />
              </Td>
            </tr>
          ))}
        </Table>
      </div>
      <Table head={["Pedido", "Cliente", "Receita", "Custo", "Lucro bruto", "Margem"]} empty={!d.byOrder.length}>
        {d.byOrder.map((o) => (
          <tr key={o.order_id}>
            <Td>
              <Link href={`/pedidos/${o.order_id}`} className="underline">
                #{o.number}
              </Link>
            </Td>
            <Td>{o.customer}</Td>
            <Td num>{formatBRL(o.revenue)}</Td>
            <Td num>{formatBRL(o.cogs)}</Td>
            <Td num>{formatBRL(o.revenue - o.cogs)}</Td>
            <Td num>{o.revenue > 0 ? bpsToPercentLabel(Math.round(((o.revenue - o.cogs) * 10000) / o.revenue)) : "—"}</Td>
          </tr>
        ))}
      </Table>
    </>
  );
}
