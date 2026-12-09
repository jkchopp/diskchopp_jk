import type { Metadata } from "next";
import Link from "next/link";
import { formatDateBR, todayISO } from "@/domain/dates";
import { formatBRL } from "@/domain/money";
import { Card, FilterBar, FilterField, inputCls, Money, PageHeader, Pagination, Stat, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { accountBalances, cashFlow } from "@/server/services/finance";
import { periodFrom } from "../../_lib/period";
import { TransferForm } from "./forms";

export const metadata: Metadata = { title: "Finanças" };

const KIND_LABEL: Record<string, string> = { payment: "Recebimento", reversal: "Estorno", expense: "Despesa", transfer: "Transferência", card_settlement: "Liquidação de cartão", adjustment: "Ajuste" };
const ACC_KIND: Record<string, string> = { cash: "Caixa", bank: "Banco", wallet: "Carteira", acquirer: "Operadora" };

type SP = { from?: string; to?: string; account?: string; kind?: string; page?: string };

export default async function FinancePage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePageCtx("finance.view");
  const sp = await searchParams;
  const p = periodFrom(sp);
  const accountId = sp.account && /^[0-9a-f-]{36}$/i.test(sp.account) ? sp.account : undefined;
  const kind = sp.kind && sp.kind in KIND_LABEL ? sp.kind : undefined;
  const [accounts, flow] = await Promise.all([accountBalances(ctx), cashFlow(ctx, { ...p, accountId, kind, page: Number(sp.page) || 1 })]);
  const total = accounts.filter((a) => a.active).reduce((s, a) => s + a.balanceCents, 0);
  return (
    <>
      <PageHeader title="Finanças" subtitle="Saldos por conta e fluxo de caixa realizado. Transferências movem saldo sem afetar receita ou despesa." />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Saldo total (contas ativas)" value={formatBRL(total)} />
        {accounts
          .filter((a) => a.active)
          .map((a) => (
            <Stat key={a.id} label={`${a.name} · ${ACC_KIND[a.kind] ?? a.kind}`} value={formatBRL(a.balanceCents)} href={`/financas?account=${a.id}`} />
          ))}
      </div>
      {can(ctx, "finance.edit") ? (
        <Card title="Transferência entre contas" className="mb-4">
          <TransferForm today={todayISO()} accounts={accounts.filter((a) => a.active).map((a) => ({ value: a.id, label: a.name }))} />
        </Card>
      ) : null}
      <h2 className="mb-2 text-lg font-semibold">Fluxo de caixa</h2>
      <FilterBar action="/financas">
        <FilterField label="De">
          <input type="date" name="from" defaultValue={p.from} className={inputCls} />
        </FilterField>
        <FilterField label="Até">
          <input type="date" name="to" defaultValue={p.to} className={inputCls} />
        </FilterField>
        <FilterField label="Conta">
          <select name="account" defaultValue={accountId ?? ""} className={inputCls}>
            <option value="">Todas</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Tipo">
          <select name="kind" defaultValue={kind ?? ""} className={inputCls}>
            <option value="">Todos</option>
            {Object.entries(KIND_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </FilterField>
      </FilterBar>
      <Table
        head={["Data", "Conta", "Tipo", "Descrição", "Pedido", "Entrada", "Saída"]}
        empty={!flow.rows.length}
        foot={
          <tr className="font-semibold">
            <Td colSpan={5}>Totais do filtro (sem transferências) · resultado {formatBRL(flow.inflowCents - flow.outflowCents)}</Td>
            <Td num>{formatBRL(flow.inflowCents)}</Td>
            <Td num>{formatBRL(flow.outflowCents)}</Td>
          </tr>
        }
      >
        {flow.rows.map((r) => (
          <tr key={r.m.id}>
            <Td>{formatDateBR(r.m.occurredOn)}</Td>
            <Td>{r.accountName}</Td>
            <Td>{KIND_LABEL[r.m.kind] ?? r.m.kind}</Td>
            <Td>
              {r.m.description}
              {r.categoryName ? <div className="text-xs text-stone-500">{r.categoryName}</div> : null}
            </Td>
            <Td>{r.orderNumber ? <Link href={`/pedidos?q=${r.orderNumber}`} className="underline">#{r.orderNumber}</Link> : "—"}</Td>
            <Td num>{r.m.direction === "in" ? <Money cents={r.m.amountCents} /> : ""}</Td>
            <Td num>{r.m.direction === "out" ? <Money cents={r.m.amountCents} /> : ""}</Td>
          </tr>
        ))}
      </Table>
      <Pagination page={flow.page} pageSize={flow.pageSize} total={flow.total} basePath="/financas" params={{ from: p.from, to: p.to, account: accountId, kind }} />
    </>
  );
}
