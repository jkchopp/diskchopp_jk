import type { Metadata } from "next";
import Link from "next/link";
import { formatDateTimeBR } from "@/domain/dates";
import { COUNT_STATUS_LABEL, ORDER_STATUS_LABEL, STOCK_MOVEMENT_LABEL } from "@/domain/labels";
import { ActionForm, SubmitButton, TextField } from "@/components/forms";
import { Alert, Badge, Card, FilterBar, FilterField, inputCls, PageHeader, Pagination, Table, Tabs, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can, type Ctx } from "@/server/context";
import { containerBalances, listCounts, negativeStockPending, stockBalances, stockLedger } from "@/server/services/stock";
import { openCountAction } from "./actions";
import { ManualMovementForm } from "./forms";

export const metadata: Metadata = { title: "Estoque" };

type SP = { tab?: string; negativo?: string; variant?: string; kind?: string; from?: string; to?: string; page?: string };

export default async function StockPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePageCtx("stock.view");
  const sp = await searchParams;
  const tab = ["saldos", "livro", "vasilhames", "contagens"].includes(sp.tab ?? "") ? sp.tab! : "saldos";
  return (
    <>
      <PageHeader title="Estoque" subtitle="Saldo físico, reservado, disponível e em consignação, derivado do livro de movimentações (sem saldo editável)." />
      <Tabs
        base="/estoque"
        current={tab}
        tabs={[
          { key: "saldos", label: "Saldos" },
          { key: "livro", label: "Movimentações" },
          { key: "vasilhames", label: "Vasilhames" },
          { key: "contagens", label: "Contagens" },
        ]}
      />
      {tab === "saldos" ? <Balances ctx={ctx} onlyNegative={sp.negativo === "1"} /> : null}
      {tab === "livro" ? <Ledger ctx={ctx} sp={sp} /> : null}
      {tab === "vasilhames" ? <Containers ctx={ctx} /> : null}
      {tab === "contagens" ? <Counts ctx={ctx} /> : null}
    </>
  );
}

async function Balances({ ctx, onlyNegative }: { ctx: Ctx; onlyNegative: boolean }) {
  const [all, neg] = await Promise.all([stockBalances(ctx), negativeStockPending(ctx)]);
  const rows = onlyNegative ? all.filter((b) => b.negative) : all.filter((b) => b.status === "active" || b.physical !== 0);
  return (
    <>
      {neg.length ? (
        <Alert tone="red">
          <strong>Estoque negativo pendente de regularização:</strong>{" "}
          {neg.map((n) => (
            <span key={n.variantId} className="mr-3 inline-block">
              {n.brand} {n.liters} L ({n.available}) —{" "}
              {n.orders.map((o) => (
                <Link key={o.orderId} href={`/pedidos/${o.orderId}`} className="underline">
                  #{o.number} ({ORDER_STATUS_LABEL[o.status as keyof typeof ORDER_STATUS_LABEL]}){" "}
                </Link>
              ))}
            </span>
          ))}
          {!onlyNegative ? (
            <Link href="/estoque?negativo=1" className="ml-2 underline">
              Filtrar
            </Link>
          ) : null}
        </Alert>
      ) : null}
      <div className="mt-3">
        <Table head={["Produto", "Litragem", "Físico", "Reservado (a expedir)", "Disponível", "Em consignação"]} empty={!rows.length}>
          {rows.map((b) => (
            <tr key={b.variantId} className={b.negative ? "bg-red-50 dark:bg-red-950/30" : undefined}>
              <Td>
                {b.brand} · {b.productName}
              </Td>
              <Td>{b.liters} L</Td>
              <Td num>{b.physical}</Td>
              <Td num>{b.reserved}</Td>
              <Td num>
                {b.available} {b.negative ? <Badge tone="red">negativo</Badge> : null}
              </Td>
              <Td num>{b.atCustomers}</Td>
            </tr>
          ))}
        </Table>
      </div>
      {can(ctx, "stock.move") ? (
        <Card title="Movimentação manual" className="mt-4">
          <ManualMovementForm canAdjust={can(ctx, "stock.approve")} variants={all.filter((b) => b.status === "active").map((b) => ({ id: b.variantId, label: `${b.brand} · ${b.productName} ${b.liters} L` }))} />
        </Card>
      ) : null}
    </>
  );
}

async function Ledger({ ctx, sp }: { ctx: Ctx; sp: SP }) {
  const balances = await stockBalances(ctx);
  const variantId = sp.variant && /^[0-9a-f-]{36}$/i.test(sp.variant) ? sp.variant : undefined;
  const kind = sp.kind && sp.kind in STOCK_MOVEMENT_LABEL ? sp.kind : undefined;
  const res = await stockLedger(ctx, { variantId, kind, from: sp.from || undefined, to: sp.to || undefined, page: Number(sp.page) || 1 });
  return (
    <>
      <FilterBar action="/estoque">
        <input type="hidden" name="tab" value="livro" />
        <FilterField label="Produto">
          <select name="variant" defaultValue={variantId ?? ""} className={inputCls}>
            <option value="">Todos</option>
            {balances.map((b) => (
              <option key={b.variantId} value={b.variantId}>
                {b.brand} {b.liters} L
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Tipo">
          <select name="kind" defaultValue={kind ?? ""} className={inputCls}>
            <option value="">Todos</option>
            {Object.entries(STOCK_MOVEMENT_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="De">
          <input type="date" name="from" defaultValue={sp.from} className={inputCls} />
        </FilterField>
        <FilterField label="Até">
          <input type="date" name="to" defaultValue={sp.to} className={inputCls} />
        </FilterField>
      </FilterBar>
      <Table head={["Quando", "Produto", "Tipo", "Físico", "Reservado", "Pedido", "Usuário", "Motivo"]} empty={!res.rows.length}>
        {res.rows.map((r) => (
          <tr key={r.m.id}>
            <Td>{formatDateTimeBR(r.m.occurredAt)}</Td>
            <Td>
              {r.brand} {r.liters} L
            </Td>
            <Td>{STOCK_MOVEMENT_LABEL[r.m.kind] ?? r.m.kind}</Td>
            <Td num>{r.m.physicalDelta ? (r.m.physicalDelta > 0 ? `+${r.m.physicalDelta}` : r.m.physicalDelta) : ""}</Td>
            <Td num>{r.m.reservedDelta ? (r.m.reservedDelta > 0 ? `+${r.m.reservedDelta}` : r.m.reservedDelta) : ""}</Td>
            <Td>
              {r.m.orderId ? (
                <Link href={`/pedidos/${r.m.orderId}`} className="underline">
                  #{r.orderNumber}
                </Link>
              ) : (
                "—"
              )}
            </Td>
            <Td>{r.userName ?? "—"}</Td>
            <Td>{r.m.reason}</Td>
          </tr>
        ))}
      </Table>
      <Pagination page={res.page} pageSize={res.pageSize} total={res.total} basePath="/estoque" params={{ tab: "livro", variant: variantId, kind, from: sp.from, to: sp.to }} />
    </>
  );
}

async function Containers({ ctx }: { ctx: Ctx }) {
  const rows = await containerBalances(ctx);
  return (
    <Table head={["Cliente", "Litragem", "Vasilhames em posse"]} empty={!rows.length}>
      {rows.map((r) => (
        <tr key={`${r.customerId}-${r.liters}`}>
          <Td>{r.customerId ? <Link href={`/clientes/${r.customerId}`} className="underline">{r.name}</Link> : "—"}</Td>
          <Td>{r.liters} L</Td>
          <Td num>{r.qty}</Td>
        </tr>
      ))}
    </Table>
  );
}

async function Counts({ ctx }: { ctx: Ctx }) {
  const rows = await listCounts(ctx);
  const hasOpen = rows.some((r) => r.c.status === "open" || r.c.status === "review");
  return (
    <>
      {can(ctx, "stock.count") && !hasOpen ? (
        <Card title="Abrir contagem semanal" className="mb-4">
          <ActionForm action={openCountAction}>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Horário de corte" name="cutoffAt" type="datetime-local" hint="Vazio = agora. Movimentações após o corte não entram na divergência." />
              <TextField label="Observações" name="notes" />
            </div>
            <SubmitButton>Abrir contagem</SubmitButton>
          </ActionForm>
        </Card>
      ) : null}
      <Table head={["Nº", "Corte", "Status", "Aberta por", ""]} empty={!rows.length}>
        {rows.map((r) => (
          <tr key={r.c.id}>
            <Td num>#{r.c.number}</Td>
            <Td>{formatDateTimeBR(r.c.cutoffAt)}</Td>
            <Td>
              <Badge tone={r.c.status === "approved" ? "green" : r.c.status === "cancelled" ? "red" : "amber"}>{COUNT_STATUS_LABEL[r.c.status as keyof typeof COUNT_STATUS_LABEL]}</Badge>
            </Td>
            <Td>{r.openedByName}</Td>
            <Td>
              <Link href={`/estoque/contagens/${r.c.id}`} className="underline">
                Abrir
              </Link>
            </Td>
          </tr>
        ))}
      </Table>
    </>
  );
}
