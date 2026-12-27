"use client";

import { useState } from "react";
import { todayISO } from "@/domain/dates";
import { centsToInput } from "@/domain/money";
import { PAYMENT_METHOD_LABEL } from "@/domain/payments";
import { ActionForm, ConfirmAction, SelectField, SubmitButton, TextArea, TextField } from "@/components/forms";
import { inputCls } from "@/components/ui";
import { cancelOrderAction, consignmentEventAction, registerPaymentAction } from "../actions";

export function PaymentForm({
  orderId,
  openCents,
  accounts,
  lines,
}: {
  orderId: string;
  openCents: number;
  accounts: { id: string; name: string; kind: string; isDefaultFor: string[] }[];
  lines: { id: string; label: string }[];
}) {
  const [method, setMethod] = useState("pix");
  const def = accounts.find((a) => a.isDefaultFor.includes(method))?.id ?? accounts[0]?.id ?? "";
  return (
    <ActionForm action={registerPaymentAction} resetOnSuccess className="@container">
      <input type="hidden" name="orderId" value={orderId} />
      <div className="grid grid-cols-1 gap-2 @[22rem]:grid-cols-2 @[36rem]:grid-cols-4">
        <TextField label="Valor (R$)" name="amount" inputMode="decimal" defaultValue={openCents > 0 ? centsToInput(openCents) : ""} required />
        <SelectField label="Forma" name="method" value={method} onChange={(e) => setMethod(e.target.value)} options={Object.entries(PAYMENT_METHOD_LABEL).map(([value, label]) => ({ value, label }))} />
        <SelectField key={method} label="Conta" name="accountId" defaultValue={def} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
        <TextField label="Data do recebimento" name="receivedOn" type="date" defaultValue={todayISO()} max={todayISO()} required />
        {method === "credit" ? <TextField label="Parcelas" name="installments" type="number" min={1} max={24} defaultValue="1" /> : null}
        <TextField label="Referência (ex.: id PIX, NSU)" name="reference" className="min-[400px]:col-span-2" />
        {lines.length ? (
          <SelectField label="Alocar primeiro na consignação" name="consignmentLineId" placeholder="Automático (mais antigo primeiro)" options={lines.map((l) => ({ value: l.id, label: l.label }))} className="min-[400px]:col-span-2" />
        ) : null}
      </div>
      <p className="text-xs text-stone-500">
        Recebimentos acima do saldo ficam como excedente explícito. Cartão gera recebível da operadora (crédito bancário na conciliação em Finanças).
      </p>
      <SubmitButton pendingLabel="Registrando…">Registrar recebimento</SubmitButton>
    </ActionForm>
  );
}

export function ConsignmentEventForm({ lineId, pending, canPay }: { lineId: string; pending: number; canPay: boolean }) {
  const [kind, setKind] = useState("consume");
  const [correction, setCorrection] = useState(false);
  return (
    <ActionForm action={consignmentEventAction} resetOnSuccess className="@container rounded-md border border-dashed border-stone-300 p-3 dark:border-stone-700">
      <input type="hidden" name="lineId" value={lineId} />
      <input type="hidden" name="correction" value={correction ? "1" : "0"} />
      <div className="grid grid-cols-1 gap-2 @[22rem]:grid-cols-2 @[36rem]:grid-cols-4">
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium" htmlFor={`k-${lineId}`}>
            Movimento
          </label>
          <select id={`k-${lineId}`} name="kind" className={inputCls} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="consume">Consumido (gera cobrança)</option>
            <option value="return_ok">Devolvido apto (volta ao estoque)</option>
            <option value="return_loss">Devolução imprópria (perda)</option>
            <option value="empty_return">Recolha de vazio (casco)</option>
          </select>
        </div>
        <TextField label={correction ? "Quantidade a estornar" : `Quantidade (pendente: ${pending})`} name="quantity" type="number" min={1} required />
        <TextField label="Condição / observação" name="condition" className="min-[400px]:col-span-2" />
        <label className="min-[400px]:col-span-2 flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-brand-700" checked={correction} onChange={(e) => setCorrection(e.target.checked)} /> Correção (estorno auditado de lançamento anterior)
        </label>
        {correction ? <TextField label="Motivo da correção" name="reason" required className="min-[400px]:col-span-2" /> : null}
      </div>
      <SubmitButton pendingLabel="Registrando…">Registrar</SubmitButton>
      {canPay ? <p className="text-xs text-stone-500">Para receber o consumo agora, use “Registrar recebimento” escolhendo esta linha: o valor é lançado uma única vez no financeiro.</p> : null}
    </ActionForm>
  );
}

export function CancelOrder({ orderId, status, items }: { orderId: string; status: string; items: { id: string; label: string; quantity: number; modality: string; pending: number }[] }) {
  const physical = status === "dispatched" || status === "delivered";
  const [returns, setReturns] = useState<Record<string, { ok: number; lost: number }>>({});
  const payload = JSON.stringify(Object.entries(returns).map(([orderItemId, r]) => ({ orderItemId, returnedOk: r.ok, lost: r.lost })));
  return (
    <ConfirmAction
      action={cancelOrderAction}
      label="Cancelar pedido"
      title="Cancelar pedido"
      requireReason
      hidden={{ orderId, returns: payload }}
      description={
        physical
          ? "Pedido já expedido: informe o que voltou apto ao estoque e o que foi perdido. A cobrança é ajustada ao que ficou com o cliente; recebimentos existentes exigem estorno explícito. Depois de cancelado, o pedido pode ser excluído se nada ficou a cobrar."
          : "As reservas de estoque e equipamentos serão liberadas e a cobrança cancelada. Recebimentos existentes exigem estorno explícito."
      }
    >
      {physical ? (
        <div className="space-y-2">
          {items.map((it) => (
            <div key={it.id} className="grid grid-cols-[1fr_5rem_5rem] items-end gap-2 text-sm">
              <span>
                {it.label} <span className="text-xs text-stone-500">(máx. {it.modality === "consignment" ? it.pending : it.quantity})</span>
              </span>
              <input
                aria-label="Voltou apto"
                type="number"
                min={0}
                placeholder="Apto"
                className={inputCls}
                onChange={(e) => setReturns((r) => ({ ...r, [it.id]: { ok: Math.max(0, Number(e.target.value) || 0), lost: r[it.id]?.lost ?? 0 } }))}
              />
              <input
                aria-label="Perdido"
                type="number"
                min={0}
                placeholder="Perda"
                className={inputCls}
                onChange={(e) => setReturns((r) => ({ ...r, [it.id]: { ok: r[it.id]?.ok ?? 0, lost: Math.max(0, Number(e.target.value) || 0) } }))}
              />
            </div>
          ))}
        </div>
      ) : null}
    </ConfirmAction>
  );
}

export function DeliverForm({ orderId, action }: { orderId: string; action: Parameters<typeof ActionForm>[0]["action"] }) {
  return (
    <ConfirmAction action={action} label="Registrar entrega" title="Registrar entrega" variant="primary" hidden={{ orderId }}>
      <TextArea label="Observações da entrega (opcional)" name="notes" />
    </ConfirmAction>
  );
}

export function SettleCardForm({ action, receivableId, netCents, accounts }: { action: Parameters<typeof ActionForm>[0]["action"]; receivableId: string; netCents: number; accounts: { id: string; name: string }[] }) {
  return (
    <ConfirmAction action={action} label="Conciliar" variant="secondary" title="Conciliar crédito da operadora" hidden={{ receivableId }} description="Informe o valor líquido efetivamente creditado; diferenças em relação ao previsto ficam registradas.">
      <TextField label="Valor líquido creditado (R$)" name="net" inputMode="decimal" defaultValue={centsToInput(netCents)} required />
      <TextField label="Data do crédito" name="settledOn" type="date" defaultValue={todayISO()} required />
      <SelectField label="Conta" name="accountId" options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
    </ConfirmAction>
  );
}
