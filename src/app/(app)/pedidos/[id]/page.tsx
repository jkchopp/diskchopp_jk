import { Fragment } from "react";
import type { Metadata } from "next";
import { formatTaxId } from "@/domain/tax-id";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDateBR, formatDateTimeBR } from "@/domain/dates";
import { EQUIPMENT_STATUS_LABEL, MODALITY_LABEL, ORDER_STATUS_LABEL, ORDER_STATUS_TONE, PAYMENT_STATUS_TONE, SERVICE_STATUS_LABEL, TASK_KIND_LABEL, TASK_STATUS_LABEL } from "@/domain/labels";
import { bpsToPercentLabel, formatBRL, formatPerLiter } from "@/domain/money";
import { boletoIdentification, PAYMENT_METHOD_LABEL, PAYMENT_STATUS_LABEL } from "@/domain/payments";
import { customerDisplayName, orderCode, orderPdfFilename } from "@/domain/order-document";
import { PRICE_ORIGIN_LABEL } from "@/domain/pricing";
import { ConfirmAction } from "@/components/forms";
import { PdfOptions } from "./pdf-options";
import { Alert, Badge, Card, DL, LinkButton, Money, PageHeader, StatusBadge, Table, Td, type Tone } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can, type Ctx } from "@/server/context";
import { auditTrail } from "@/server/services/metrics";
import { getOrder } from "@/server/services/orders";
import { orderPayments } from "@/server/services/payments";
import { orderPonteBoletos } from "@/server/ponte/boletos";
import { NOME_PARCEIRO, isParceiro, ponteLigada } from "@/server/ponte/protocol";
import { listAccounts } from "@/server/services/settings";
import type { OrderTotalsSummary } from "@/server/services/orders";
import { closeOrderAction, confirmOrderAction, deleteDraftAction, deleteOrderAction, deliverOrderAction, dispatchOrderAction, recalcOrderAction, reversePaymentAction } from "../actions";
import { CancelOrder, ConsignmentEventForm, DeliverForm, PaymentForm } from "./panels";

export const metadata: Metadata = { title: "Pedido" };

const BOLETO_LABEL: Record<string, string> = { emitido: "em aberto", pago: "pago", baixado: "baixado", cancelado: "cancelado" };
const BOLETO_TONE: Record<string, Tone> = { emitido: "blue", pago: "green", baixado: "gray", cancelado: "red" };

function addressText(a: Record<string, unknown> | null | undefined) {
  if (!a) return "";
  return [[a.street, a.number].filter(Boolean).join(", "), a.complement, a.district, [a.city, a.state].filter(Boolean).join("/")].filter(Boolean).join(" — ");
}

async function loadExtras(ctx: Ctx, id: string, full: boolean) {
  if (!full) return { pays: null, accounts: [], history: null, boletos: [] };
  const [pays, accounts, history, boletos] = await Promise.all([
    orderPayments(ctx, id),
    can(ctx, "finance.payment_register") ? listAccounts(ctx) : Promise.resolve([]),
    can(ctx, "audit.view") ? auditTrail(ctx, { entityId: id }) : Promise.resolve(null),
    // Ponte financeira desligada: não busca nem mostra boletos de outros sistemas.
    ponteLigada() ? orderPonteBoletos(ctx, id).catch(() => []) : Promise.resolve([]),
  ]);
  return { pays, accounts, history, boletos };
}

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePageCtx(["orders.view", "orders.view_assigned"]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await getOrder(ctx, id).catch(() => null);
  if (!d) notFound();
  const full = can(ctx, "orders.view");
  const { pays, accounts, history, boletos } = await loadExtras(ctx, id, full);
  const o = d.order;
  const t = o.totals as OrderTotalsSummary | null;
  const status = o.status;
  const fin = d.finance;
  const code = orderCode(o.number, o.orderDate, status === "draft");
  const fileArgs = { code, draft: status === "draft", customerName: customerDisplayName(d.customer) };
  const pdfNames = { ambas: orderPdfFilename(fileArgs), cliente: orderPdfFilename({ ...fileArgs, via: "cliente" }), jk: orderPdfFilename({ ...fileArgs, via: "jk" }) };
  const additions = ((o.additions ?? []) as { label: string; amountCents: number }[]).filter((a) => a.amountCents);
  const openLines = d.consignment.filter((l) => l.delivered > l.consumed + l.returnedOk + l.returnedLoss);

  return (
    <>
      <PageHeader
        title={`Pedido #${o.number}`}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold tabular-nums">{code}</span>
            <StatusBadge labels={ORDER_STATUS_LABEL} tones={ORDER_STATUS_TONE} value={status} />
            {fin && status !== "draft" && status !== "cancelled" ? <StatusBadge labels={PAYMENT_STATUS_LABEL} tones={PAYMENT_STATUS_TONE} value={fin.mainStatus === "paid" && fin.status === "paid" ? "paid" : fin.status} /> : null}
            {fin && fin.consignment.dueCents > 0 ? <Badge tone="purple">Consignação: {PAYMENT_STATUS_LABEL[fin.consignment.status]}</Badge> : null}
            {openLines.length ? <Badge tone="yellow">{openLines.reduce((a, l) => a + l.delivered - l.consumed - l.returnedOk - l.returnedLoss, 0)} barril(is) consignado(s) pendente(s)</Badge> : null}
            <span className="text-xs">versão {o.version}</span>
          </span>
        }
        actions={
          <>
            <PdfOptions orderId={id} filenames={pdfNames} />
            {can(ctx, "orders.edit") && !["cancelled", "closed"].includes(status) ? <LinkButton href={`/pedidos/${id}/editar`}>Editar</LinkButton> : null}
            {status === "draft" && can(ctx, "orders.create") ? (
              <ConfirmAction action={confirmOrderAction} label="Confirmar pedido" variant="primary" title="Confirmar pedido" hidden={{ orderId: id }} description="Reserva estoque e equipamentos, cria a cobrança e as tarefas da agenda e congela a fotografia comercial dos itens (marca, litros, custo, preço, descontos, origem e versão da regra)." />
            ) : null}
            {status === "confirmed" && can(ctx, "orders.dispatch") ? (
              <ConfirmAction action={dispatchOrderAction} label="Registrar expedição" variant="primary" title="Expedir pedido" hidden={{ orderId: id }} description="Converte a reserva em saída física única (venda, consignado e bonificação), reconhece receita e custo da venda e retira os equipamentos." />
            ) : null}
            {status === "dispatched" && can(ctx, "orders.dispatch") ? <DeliverForm orderId={id} action={deliverOrderAction} /> : null}
            {status === "delivered" && (can(ctx, "orders.edit") || can(ctx, "finance.payment_register")) ? (
              <ConfirmAction action={closeOrderAction} label="Encerrar" variant="secondary" title="Encerrar pedido" hidden={{ orderId: id }} description={d.closure && !d.closure.closable ? `Pendências: ${d.closure.blockers.join("; ")}.` : "Todas as pendências foram resolvidas."} />
            ) : null}
            {status === "confirmed" && can(ctx, "pricing.recalculate") ? (
              <ConfirmAction action={recalcOrderAction} label="Recalcular preços" variant="secondary" title="Recalcular preços do pedido confirmado" requireReason hidden={{ orderId: id }} description="Reaplica as regras de preço vigentes. A ação é auditada e ajusta a cobrança." />
            ) : null}
            {status === "draft" && can(ctx, "orders.cancel") ? (
              <ConfirmAction action={deleteDraftAction} label="Excluir rascunho" title="Excluir rascunho" hidden={{ orderId: id }} redirectTo="/pedidos" description="Rascunhos não têm efeitos e podem ser excluídos." />
            ) : null}
            {(status === "confirmed" || status === "cancelled") && can(ctx, "orders.cancel") && !o.deletedAt ? (
              <ConfirmAction
                action={deleteOrderAction}
                label="Excluir pedido"
                title={`Excluir pedido ${code}`}
                confirmLabel="Excluir pedido"
                requireReason
                reasonLabel="Motivo da exclusão"
                hidden={{ orderId: id }}
                redirectTo="/pedidos"
                description={
                  status === "confirmed"
                    ? "O pedido será cancelado (libera reservas de estoque e equipamentos, cancela a cobrança e as tarefas da agenda) e sairá das listas. Fica registrado no histórico de auditoria. Pedidos com recebimentos precisam ter o recebimento estornado antes."
                    : "O pedido sairá das listas. Fica registrado no histórico de auditoria. Pedidos com recebimentos ou valores ainda a cobrar não podem ser excluídos."
                }
              />
            ) : null}
            {["confirmed", "dispatched", "delivered"].includes(status) && can(ctx, "orders.cancel") ? (
              <CancelOrder
                orderId={id}
                status={status}
                items={d.items.filter((i) => i.modality !== "bonus" || true).map((i) => {
                  const line = d.consignment.find((l) => l.orderItemId === i.id);
                  return { id: i.id, label: `${i.brand} ${i.productName} ${i.liters} L · ${MODALITY_LABEL[i.modality as "sale"]}`, quantity: i.quantity, modality: i.modality, pending: line ? line.delivered - line.consumed - line.returnedOk - line.returnedLoss : 0 };
                })}
              />
            ) : null}
          </>
        }
      />

      {o.deletedAt ? (
        <Alert tone="red">
          Pedido excluído em {formatDateTimeBR(o.deletedAt)}
          {o.deleteReason ? `: ${o.deleteReason}` : ""}. Ele não aparece mais nas listas.
        </Alert>
      ) : status === "cancelled" ? (
        <Alert tone="red">Pedido cancelado{o.cancelReason ? `: ${o.cancelReason}` : ""}.</Alert>
      ) : null}
      {d.closure && status === "delivered" && !d.closure.closable ? <Alert>Para encerrar: {d.closure.blockers.join("; ")}.</Alert> : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Dados principais">
            <DL
              items={[
                ["Cliente", d.customer ? (full ? <Link href={`/clientes/${d.customer.id}`} className="text-brand-800 underline dark:text-brand-200">{d.customer.name}</Link> : d.customer.name) : "—"],
                ...(full && d.customer?.document ? ([["Documento", `${formatTaxId(d.customer.document)}${d.customer.fromSnapshot ? " (na confirmação)" : ""}`]] as [string, string][]) : []),
                ["Telefone", d.customer?.phone],
                ["Data do pedido", formatDateBR(o.orderDate)],
                ["Evento", o.eventDate ? `${formatDateBR(o.eventDate)} ${o.eventStart ?? ""}${o.eventEnd ? `–${o.eventEnd}` : ""}` : null],
                ["Endereço de entrega / evento", addressText(o.deliveryAddress as Record<string, unknown>) || o.eventLocation],
                ["Entrega", o.deliveryDate ? `${formatDateBR(o.deliveryDate)} ${o.deliveryWindowStart ?? ""}${o.deliveryWindowEnd ? `–${o.deliveryWindowEnd}` : ""}` : null],
                ["Recolha", o.pickupDate ? `${formatDateBR(o.pickupDate)} ${o.pickupTime ?? ""}` : null],
                ["Contato no local", [o.onsiteContactName, o.onsiteContactPhone].filter(Boolean).join(" · ")],
                ["Entregador", d.driverName],
                ["Observações de entrega", o.deliveryNotes],
                ...(full ? ([["Observações internas", o.internalNotes]] as [string, string][]) : []),
              ]}
            />
          </Card>

          <Card title="Produtos">
            <Table head={["Produto", "Modalidade", "Qtd.", ...(full ? ["Preço", "Origem", "Total"] : []), ...(can(ctx, "orders.view_costs") ? ["Custo"] : [])]} empty={!d.items.length}>
              {d.items.map((i) => (
                <tr key={i.id}>
                  <Td>
                    {i.brand} {i.productName} <span className="text-stone-500">{i.liters} L</span>
                  </Td>
                  <Td>{MODALITY_LABEL[i.modality as "sale"]}</Td>
                  <Td num>{i.quantity}</Td>
                  {full ? (
                    <>
                      <Td num>
                        {i.modality === "bonus" ? "R$ 0,00" : formatBRL(i.barrelCents)}
                        <div className="text-xs text-stone-500">{i.modality === "bonus" ? "" : formatPerLiter(i.pricePerLiterE4)}</div>
                      </Td>
                      <Td>
                        <Badge tone={i.priceOrigin === "manual" ? "yellow" : "blue"}>{PRICE_ORIGIN_LABEL[i.priceOrigin as "manual"] ?? i.priceOrigin}</Badge>
                        {i.manualReason ? <div className="text-xs text-stone-500">{i.manualReason}</div> : null}
                      </Td>
                      <Td num>{i.modality === "consignment" ? <span title="Potencial">{formatBRL((i.barrelCents ?? 0) * i.quantity)}*</span> : <Money cents={i.lineCents} />}</Td>
                    </>
                  ) : null}
                  {can(ctx, "orders.view_costs") ? (
                    <Td num>
                      <Money cents={i.costCents} />
                    </Td>
                  ) : null}
                </tr>
              ))}
            </Table>
            {full && t ? (
              <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:max-w-md sm:justify-self-end">
                <dt>Vendas</dt>
                <dd className="text-right">
                  <Money cents={t.salesSubtotalCents} />
                </dd>
                <dt>Serviços</dt>
                <dd className="text-right">
                  <Money cents={t.servicesTotalCents} />
                </dd>
                <dt>Taxa de entrega</dt>
                <dd className="text-right">
                  <Money cents={t.deliveryFeeCents} />
                </dd>
                {additions.length ? (
                  additions.map((a, i) => (
                    <Fragment key={i}>
                      <dt>{a.label?.trim() || "Acréscimo sem descrição"}</dt>
                      <dd className="text-right">
                        + <Money cents={a.amountCents} />
                      </dd>
                    </Fragment>
                  ))
                ) : t.additionsTotalCents ? (
                  <>
                    <dt>Acréscimo sem descrição</dt>
                    <dd className="text-right">
                      + <Money cents={t.additionsTotalCents} />
                    </dd>
                  </>
                ) : null}
                <dt>Desconto</dt>
                <dd className="text-right">
                  <Money cents={-t.discountCents} />
                </dd>
                <dt className="font-semibold">Total devido</dt>
                <dd className="text-right font-semibold">
                  <Money cents={t.dueTotalCents} />
                </dd>
                <dt className="text-stone-500">* Potencial consignado</dt>
                <dd className="text-right text-stone-500">
                  <Money cents={t.consignedPotentialCents} />
                </dd>
                {can(ctx, "orders.view_costs") ? (
                  <>
                    <dt className="text-stone-500">Custo venda / margem</dt>
                    <dd className="text-right text-stone-500">
                      {formatBRL(t.saleCostCents ?? 0)} · {bpsToPercentLabel(t.saleMarginBps)}
                    </dd>
                  </>
                ) : null}
              </dl>
            ) : null}
          </Card>

          {d.consignment.length ? (
            <Card title="Consignação por barril">
              <div className="space-y-4">
                {d.consignment.map((l) => {
                  const item = d.items.find((i) => i.id === l.orderItemId);
                  const pending = l.delivered - l.consumed - l.returnedOk - l.returnedLoss;
                  return (
                    <div key={l.id} className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="font-medium">
                          {item ? `${item.brand} ${item.productName} ${item.liters} L` : "Item"} — entregue {l.delivered}
                        </span>
                        <span className="flex flex-wrap gap-1">
                          <Badge tone="yellow">Pendente {pending}</Badge>
                          <Badge tone="blue">Consumido {l.consumed}</Badge>
                          <Badge tone="green">Devolvido {l.returnedOk}</Badge>
                          {l.returnedLoss ? <Badge tone="red">Perda {l.returnedLoss}</Badge> : null}
                          <Badge>Vazios recolhidos {l.emptiesReturned}</Badge>
                        </span>
                      </div>
                      {full && l.unitCents !== null ? (
                        <p className="text-xs text-stone-500">
                          Potencial pendente {formatBRL(pending * l.unitCents)} · devido pelo consumo {formatBRL(l.consumed * l.unitCents)}
                        </p>
                      ) : null}
                      {can(ctx, "consignment.manage") && (pending > 0 || l.consumed > l.emptiesReturned || l.consumed + l.returnedOk + l.returnedLoss > 0) ? (
                        <ConsignmentEventForm lineId={l.id} pending={pending} canPay={can(ctx, "finance.payment_register")} />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </Card>
          ) : null}

          {d.services.length ? (
            <Card title="Serviços técnicos">
              <Table head={["Serviço", "Qtd.", "Responsável", "Data", "Situação", ...(full ? ["Valor"] : [])]}>
                {d.services.map((s) => (
                  <tr key={s.id}>
                    <Td>
                      {s.serviceName}
                      {s.description ? <div className="text-xs text-stone-500">{s.description}</div> : null}
                    </Td>
                    <Td num>{s.quantity}</Td>
                    <Td>{s.responsibleName ?? "—"}</Td>
                    <Td>{formatDateBR(s.scheduledDate)}</Td>
                    <Td>{(SERVICE_STATUS_LABEL as Record<string, string>)[s.status] ?? s.status}</Td>
                    {full ? <Td num>{s.charged ? <Money cents={(s.unitCents ?? 0) * s.quantity} /> : "sem cobrança"}</Td> : null}
                  </tr>
                ))}
              </Table>
            </Card>
          ) : null}

          {d.equipment.length ? (
            <Card title="Equipamentos">
              <Table head={["Equipamento", "Modo", "Situação no pedido", "Status atual", "Local"]}>
                {d.equipment.map((e) => (
                  <tr key={e.id}>
                    <Td>
                      {e.code} · {e.name}
                    </Td>
                    <Td>{e.mode === "fixed" ? "Fixo no cliente" : "Temporário"}</Td>
                    <Td>{e.status}</Td>
                    <Td>{(EQUIPMENT_STATUS_LABEL as Record<string, string>)[e.equipmentStatus] ?? e.equipmentStatus}</Td>
                    <Td>{e.location}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          ) : null}
        </div>

        <div className="space-y-4">
          {fin && pays ? (
            <Card title="Pagamento">
              <dl className="space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt>Cobrado (inclui consumo)</dt>
                  <dd>
                    <Money cents={fin.dueCents} />
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt>Recebido (alocado)</dt>
                  <dd>
                    <Money cents={fin.paidCents} />
                  </dd>
                </div>
                <div className="flex justify-between font-semibold">
                  <dt>Saldo</dt>
                  <dd>
                    <Money cents={Math.max(0, fin.openCents)} />
                  </dd>
                </div>
                {fin.excessCents > 0 ? (
                  <div className="flex justify-between text-blue-800 dark:text-blue-300">
                    <dt>Excedente a regularizar</dt>
                    <dd>
                      <Money cents={fin.excessCents} />
                    </dd>
                  </div>
                ) : null}
              </dl>
              {(o.paymentPlan as { method: string; amountCents: number; installments?: number; boleto?: { dueDate?: string; code?: string } }[]).length ? (
                <div className="mt-3 border-t border-stone-200 pt-2 text-xs dark:border-stone-800">
                  <p className="font-medium">Combinado</p>
                  {(o.paymentPlan as { method: string; amountCents: number; installments?: number; boleto?: { dueDate?: string; code?: string; idCode?: string } }[]).map((p, i) => (
                    <p key={i}>
                      {PAYMENT_METHOD_LABEL[p.method as "pix"]} {formatBRL(p.amountCents)}
                      {p.method === "credit" ? ` em ${p.installments ?? 1}x` : ""}
                      {p.boleto?.dueDate ? ` · vence ${formatDateBR(p.boleto.dueDate)}` : ""}
                      {p.method === "boleto" && boletoIdentification(p.boleto).idCode ? ` · código do boleto ${boletoIdentification(p.boleto).idCode}` : ""}
                    </p>
                  ))}
                </div>
              ) : null}
              {pays.charges.length ? (
                <div className="mt-3 border-t border-stone-200 pt-2 text-xs dark:border-stone-800">
                  <p className="font-medium">Cobranças</p>
                  {pays.charges.map((c) => (
                    <p key={c.id} className={c.cancelledAt ? "line-through opacity-60" : ""}>
                      {c.description} · {formatBRL(c.amountCents)} · pago {formatBRL(c.paidCents)} · vence {formatDateBR(c.dueDate)}
                    </p>
                  ))}
                </div>
              ) : null}
              {can(ctx, "finance.payment_register") && !["draft", "cancelled", "closed"].includes(status) ? (
                <div className="mt-4 border-t border-stone-200 pt-3 dark:border-stone-800">
                  <PaymentForm
                    orderId={id}
                    openCents={fin.openCents}
                    accounts={accounts.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, kind: a.kind, isDefaultFor: (a.isDefaultFor as string[]) ?? [] }))}
                    lines={d.consignment.map((l) => {
                      const item = d.items.find((i) => i.id === l.orderItemId);
                      return { id: l.id, label: item ? `${item.brand} ${item.productName} ${item.liters} L` : l.id.slice(0, 8) };
                    })}
                  />
                </div>
              ) : null}
            </Card>
          ) : null}

          {boletos.length ? (
            <Card title="Boletos emitidos">
              <ul className="space-y-3 text-sm">
                {boletos.map((b) => (
                  <li key={b.id} className="border-b border-stone-100 pb-2 last:border-0 dark:border-stone-800">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {b.vencimento ? `Vence ${formatDateBR(b.vencimento)}` : "Sem vencimento"}
                        {b.parcela != null && boletos.length > 1 ? ` · parcela ${b.parcela + 1}` : ""}{" "}
                        <Badge tone={BOLETO_TONE[b.situacao] ?? "gray"}>{BOLETO_LABEL[b.situacao] ?? b.situacao}</Badge>
                      </span>
                      <Money cents={b.valorCents} />
                    </div>
                    {b.linhaDigitavel ? (
                      <p className="mt-1 break-all font-mono text-xs select-all" aria-label="Linha digitável">
                        {b.linhaDigitavel}
                      </p>
                    ) : null}
                    <div className="text-xs text-stone-500">
                      Gerado no {isParceiro(b.origem) ? NOME_PARCEIRO[b.origem] : b.origem}
                      {b.nossoNumero ? ` · nosso número ${b.nossoNumero}` : ""}
                      {b.numeroDocumento ? ` · documento ${b.numeroDocumento}` : ""}
                      {` · atualizado ${formatDateTimeBR(b.atualizadoEm)}`}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {pays?.payments.length ? (
            <Card title="Recebimentos">
              <ul className="space-y-3 text-sm">
                {pays.payments.map((p) => (
                  <li key={p.id} className="border-b border-stone-100 pb-2 last:border-0 dark:border-stone-800">
                    <div className="flex justify-between gap-2">
                      <span>
                        {PAYMENT_METHOD_LABEL[p.method as "pix"]} · {formatDateBR(p.receivedOn)}
                        {p.status === "reversed" ? <Badge tone="red">estornado</Badge> : null}
                        {p.status === "reversal" ? <Badge tone="red">estorno</Badge> : null}
                      </span>
                      <Money cents={p.amountCents} />
                    </div>
                    <div className="text-xs text-stone-500">
                      {p.accountName}
                      {p.reference ? ` · ${p.reference}` : ""}
                      {p.receivableStatus ? ` · operadora: ${p.receivableStatus === "pending" ? "a liquidar" : p.receivableStatus}` : ""}
                      {p.reversalReason ? ` · motivo: ${p.reversalReason}` : ""}
                    </div>
                    {p.allocations.length ? <div className="text-xs text-stone-500">Alocado: {p.allocations.map((a) => `${a.description} ${formatBRL(a.amountCents)}`).join("; ")}</div> : null}
                    {p.status === "active" && can(ctx, "finance.payment_reverse") ? (
                      <div className="mt-1">
                        <ConfirmAction action={reversePaymentAction} label="Estornar" title="Estornar recebimento" requireReason hidden={{ paymentId: p.id }} description={`Estorno de ${formatBRL(p.amountCents)}. O lançamento original é preservado e um lançamento inverso é criado.`} />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card title="Agenda">
            {d.tasks.length ? (
              <ul className="space-y-2 text-sm">
                {d.tasks.map((tk) => (
                  <li key={tk.id}>
                    <span className="font-medium">{(TASK_KIND_LABEL as Record<string, string>)[tk.kind] ?? tk.kind}</span> · {formatDateBR(tk.scheduledDate)} {tk.windowStart ?? ""}
                    <div className="text-xs text-stone-500">
                      {(TASK_STATUS_LABEL as Record<string, string>)[tk.status] ?? tk.status} · {tk.assignedName ?? "sem responsável"}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-stone-500">Tarefas são criadas na confirmação.</p>
            )}
          </Card>

          {history ? (
            <Card title="Histórico (auditoria)">
              <ul className="max-h-80 space-y-2 overflow-y-auto text-xs">
                {history.rows.map(({ a: h, userName }) => (
                  <li key={h.id}>
                    <span className="font-medium">{h.action}</span> · {userName ?? "sistema"} · {formatDateTimeBR(h.createdAt)}
                    {h.reason ? <div className="text-stone-500">Motivo: {h.reason}</div> : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
