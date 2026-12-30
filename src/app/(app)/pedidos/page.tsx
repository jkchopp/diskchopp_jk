import type { Metadata } from "next";
import Link from "next/link";
import { formatDateBR } from "@/domain/dates";
import { CUSTOMER_KIND_LABEL, ORDER_STATUS_LABEL, ORDER_STATUS_TONE, PAYMENT_STATUS_TONE } from "@/domain/labels";
import { derivePaymentStatus, PAYMENT_STATUS_LABEL } from "@/domain/payments";
import { Alert, FilterBar, FilterField, inputCls, LinkButton, Money, PageHeader, Pagination, StatusBadge, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { listOrders } from "@/server/services/orders";
import { ConfirmAction } from "@/components/forms";
import { markOrderOpenAction, markOrderPaidAction } from "./actions";

export const metadata: Metadata = { title: "Pedidos" };

type SP = { excluido?: string; q?: string; from?: string; to?: string; kind?: string; status?: string; payment?: string; consig?: string; cliente?: string; page?: string };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePageCtx(["orders.view", "orders.view_assigned"]);
  const sp = await searchParams;
  const res = await listOrders(ctx, {
    q: sp.q?.slice(0, 100),
    from: sp.from || undefined,
    to: sp.to || undefined,
    customerKind: sp.kind || undefined,
    status: sp.status || undefined,
    payment: sp.payment || undefined,
    consignmentPending: sp.consig === "1",
    customerId: sp.cliente && /^[0-9a-f-]{36}$/i.test(sp.cliente) ? sp.cliente : undefined,
    page: Number(sp.page) || 1,
  });
  const full = can(ctx, "orders.view");
  const canPay = can(ctx, "finance.payment_register");
  const canReopen = can(ctx, "finance.payment_reverse");
  return (
    <>
      <PageHeader
        title="Pedidos"
        subtitle={full ? "Pesquise por número, cliente, telefone ou evento." : "Pedidos atribuídos a você."}
        actions={
          <>
            {full ? <LinkButton href="/pedidos/consignacoes">Consignações pendentes</LinkButton> : null}
            {can(ctx, "orders.create") && can(ctx, "finance.payment_register") ? <LinkButton href="/pedidos/importar">Importar pedidos</LinkButton> : null}
            {can(ctx, "orders.create") ? (
              <LinkButton href="/pedidos/novo" variant="primary">
                Novo pedido
              </LinkButton>
            ) : null}
          </>
        }
      />
      {sp.excluido ? (
        <div className="mb-4">
          <Alert tone="green">Pedido excluído.</Alert>
        </div>
      ) : null}
      <FilterBar action="/pedidos">
        {sp.cliente ? <input type="hidden" name="cliente" value={sp.cliente} /> : null}
        <FilterField label="Busca">
          <input name="q" defaultValue={sp.q} placeholder="Nº, cliente, telefone, evento" className={inputCls} />
        </FilterField>
        <FilterField label="De">
          <input type="date" name="from" defaultValue={sp.from} className={inputCls} />
        </FilterField>
        <FilterField label="Até">
          <input type="date" name="to" defaultValue={sp.to} className={inputCls} />
        </FilterField>
        <FilterField label="Tipo de cliente">
          <select name="kind" defaultValue={sp.kind ?? ""} className={inputCls}>
            <option value="">Todos</option>
            <option value="fixed">Ponto fixo</option>
            <option value="event">Eventual</option>
          </select>
        </FilterField>
        <FilterField label="Situação operacional">
          <select name="status" defaultValue={sp.status ?? ""} className={inputCls}>
            <option value="">Todas</option>
            <option value="open">Em andamento</option>
            <option value="valid">Válidos (exceto rascunho/cancelado)</option>
            {Object.entries(ORDER_STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </FilterField>
        {full ? (
          <>
            <FilterField label="Situação financeira">
              <select name="payment" defaultValue={sp.payment ?? ""} className={inputCls}>
                <option value="">Todas</option>
                <option value="open">Em aberto</option>
                <option value="partial">Parcial</option>
                <option value="pending">Com saldo a receber</option>
                <option value="paid">Pago</option>
              </select>
            </FilterField>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" name="consig" value="1" defaultChecked={sp.consig === "1"} className="accent-brand-700" /> Consignação pendente
            </label>
          </>
        ) : null}
      </FilterBar>

      <Table
        head={["Nº", "Cliente", "Data", "Evento/entrega", "Status", ...(full ? ["Financeiro", "Devido", "Recebido"] : []), "Consig."]}
        empty={res.rows.length === 0}
        foot={
          full && res.sums ? (
            <tr>
              <td colSpan={9} className="px-3 py-2 text-sm">
                Pedidos válidos no filtro — total devido <Money cents={res.sums.due} /> · potencial consignado (não devido) <Money cents={res.sums.potential} />
              </td>
            </tr>
          ) : undefined
        }
      >
        {res.rows.map((o) => {
          const pay = full ? derivePaymentStatus(o.chargedCents ?? 0, o.paidCents ?? 0) : null;
          return (
            <tr key={o.id} className="hover:bg-stone-50 dark:hover:bg-stone-800/50">
              <Td>
                <Link href={`/pedidos/${o.id}`} className="font-semibold text-brand-800 hover:underline dark:text-brand-200">
                  #{o.number}
                </Link>
              </Td>
              <Td>
                <div className="font-medium">{o.customerName}</div>
                <div className="text-xs text-stone-500">{CUSTOMER_KIND_LABEL[o.customerKind as "fixed" | "event"]}</div>
              </Td>
              <Td>{formatDateBR(o.orderDate)}</Td>
              <Td>
                <div>{o.eventDate ? `Evento ${formatDateBR(o.eventDate)}` : o.deliveryDate ? `Entrega ${formatDateBR(o.deliveryDate)}` : "—"}</div>
                <div className="max-w-56 truncate text-xs text-stone-500">{o.eventLocation}</div>
              </Td>
              <Td>
                <StatusBadge labels={ORDER_STATUS_LABEL} tones={ORDER_STATUS_TONE} value={o.status} />
              </Td>
              {full ? (
                <>
                  <Td>
                    {o.status === "draft" || o.status === "cancelled" ? (
                      "—"
                    ) : (
                      <div className="flex flex-col items-start gap-1.5">
                        <StatusBadge labels={PAYMENT_STATUS_LABEL} tones={PAYMENT_STATUS_TONE} value={pay} />
                        {pay !== "paid" && canPay ? (
                          <ConfirmAction
                            action={markOrderPaidAction}
                            hidden={{ orderId: o.id }}
                            variant="secondary"
                            label="Marcar pago"
                            title={`Marcar o pedido #${o.number} como pago?`}
                            description="Registra hoje o recebimento do saldo em aberto, na forma de pagamento do pedido. Entra no caixa e no financeiro."
                            confirmLabel="Marcar pago"
                          />
                        ) : null}
                        {(o.paidCents ?? 0) > 0 && canReopen ? (
                          <ConfirmAction
                            action={markOrderOpenAction}
                            hidden={{ orderId: o.id }}
                            variant="secondary"
                            label="Marcar em aberto"
                            title={`Voltar o pedido #${o.number} para em aberto?`}
                            description="Estorna os recebimentos registrados neste pedido. Eles ficam no histórico como estornados e saem do caixa."
                            confirmLabel="Marcar em aberto"
                          />
                        ) : null}
                      </div>
                    )}
                  </Td>
                  <Td num>
                    <Money cents={o.chargedCents || o.dueTotalCents} />
                  </Td>
                  <Td num>
                    <Money cents={o.paidCents} />
                  </Td>
                </>
              ) : null}
              <Td num>{o.consignmentPending ? `${o.consignmentPending} barril(is)` : "—"}</Td>
            </tr>
          );
        })}
      </Table>
      <Pagination page={res.page} pageSize={res.pageSize} total={res.total} basePath="/pedidos" params={{ ...sp, page: undefined }} />
    </>
  );
}
