"use client";

import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextArea, TextField } from "@/components/forms";
import { SearchSelectField } from "@/components/search-select";
import { Alert } from "@/components/ui";
import { availabilityCheckAction, moveEquipmentAction, saveEquipmentAction } from "./actions";

type Init = { id: string; name: string; category: string; code: string; assetTag: string; internalValue: string; serialNumber: string; taps: number; weightKg: string; specs: string; condition: string };

export function EquipmentForm({ initial, showValue }: { initial?: Init; showValue: boolean }) {
  return (
    <ActionForm action={saveEquipmentAction} resetOnSuccess={!initial} redirectTo={initial ? undefined : (id) => `/equipamentos/${id as string}`}>
      {initial ? <input type="hidden" name="id" value={initial.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-4">
        <TextField label="Nome" name="name" defaultValue={initial?.name} required />
        <TextField label="Categoria" name="category" defaultValue={initial?.category ?? "Chopeira"} required />
        <TextField label="Código interno" name="code" defaultValue={initial?.code} required />
        <TextField label="Patrimônio" name="assetTag" defaultValue={initial?.assetTag} />
        {showValue ? <TextField label="Valor patrimonial (R$)" name="internalValue" inputMode="decimal" defaultValue={initial?.internalValue} hint="Uso interno: não aparece no PDF." /> : <input type="hidden" name="internalValue" value={initial?.internalValue ?? "0"} />}
        <TextField label="Nº de série" name="serialNumber" defaultValue={initial?.serialNumber} />
        <TextField label="Torneiras" name="taps" type="number" min={0} max={20} defaultValue={initial?.taps ?? 1} />
        <TextField label="Peso (kg)" name="weightKg" inputMode="decimal" defaultValue={initial?.weightKg} />
        <TextField label="Estado de conservação" name="condition" defaultValue={initial?.condition ?? "bom"} />
      </div>
      <TextArea label="Especificações" name="specs" defaultValue={initial?.specs} />
      <SubmitButton>Salvar</SubmitButton>
    </ActionForm>
  );
}

const KINDS = [
  { value: "maintenance_start", label: "Enviar para manutenção" },
  { value: "maintenance_end", label: "Retorno da manutenção" },
  { value: "sanitization", label: "Registrar higienização" },
  { value: "return", label: "Retorno do cliente/evento" },
  { value: "withdraw", label: "Retirada de ponto fixo" },
  { value: "fix", label: "Fixar em cliente" },
  { value: "transfer", label: "Transferir para outro cliente" },
  { value: "write_off", label: "Baixa patrimonial" },
];

export function MoveForm({ equipmentId, customers, people }: { equipmentId: string; customers: { id: string; name: string; hint?: string }[]; people: { id: string; name: string }[] }) {
  const [kind, setKind] = useState("sanitization");
  const needsCustomer = kind === "fix" || kind === "transfer";
  return (
    <ActionForm action={moveEquipmentAction} resetOnSuccess>
      <input type="hidden" name="equipmentId" value={equipmentId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField label="Movimentação" name="kind" value={kind} onChange={(e) => setKind(e.target.value)} options={KINDS} />
        {needsCustomer ? <SearchSelectField label="Cliente" name="customerId" placeholder="Selecione" required options={customers.map((c) => ({ value: c.id, label: c.name, hint: c.hint }))} /> : null}
        <TextField label="Local" name="location" />
        <SelectField label="Responsável" name="responsibleUserId" placeholder="—" options={people.map((p) => ({ value: p.id, label: p.name }))} />
        {needsCustomer ? <TextField label="Previsão de retirada" name="expectedReturnDate" type="date" /> : null}
      </div>
      <TextField label={kind === "write_off" ? "Motivo da baixa" : "Observações"} name="notes" required={kind === "write_off"} />
      <SubmitButton>Registrar</SubmitButton>
    </ActionForm>
  );
}

export function AvailabilityForm({ equipmentId }: { equipmentId: string }) {
  const [res, setRes] = useState<{ available: boolean; conflicts: { number: number | null; orderId: string | null }[] } | null>(null);
  return (
    <ActionForm action={availabilityCheckAction} idempotent={false} onSuccess={(d) => setRes(d as typeof res)}>
      <input type="hidden" name="equipmentId" value={equipmentId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Início" name="start" type="datetime-local" required />
        <TextField label="Fim (vazio = sem data, ponto fixo)" name="end" type="datetime-local" />
      </div>
      <SubmitButton variant="secondary" pendingLabel="Consultando…">
        Consultar disponibilidade
      </SubmitButton>
      {res ? (
        res.available ? (
          <Alert tone="green">Disponível no período.</Alert>
        ) : (
          <Alert tone="red">Indisponível: conflito com {res.conflicts.map((c) => (c.number ? `pedido #${c.number}` : "reserva")).join(", ")}.</Alert>
        )
      ) : null}
    </ActionForm>
  );
}
