"use client";

import { ActionForm, SelectField, SubmitButton, TextArea, TextField } from "@/components/forms";
import { saveServiceAction, updateExecutionAction } from "./actions";

export const CATEGORY_OPTIONS = [
  { value: "installation", label: "Instalação" },
  { value: "uninstallation", label: "Retirada" },
  { value: "sanitization", label: "Higienização" },
  { value: "maintenance", label: "Manutenção" },
  { value: "delivery", label: "Entrega/frete" },
  { value: "other", label: "Outro" },
];

export function ServiceForm({ initial }: { initial?: { id: string; name: string; description: string; category: string; price: string; status: string; checklist: string[] } }) {
  return (
    <ActionForm action={saveServiceAction} resetOnSuccess={!initial}>
      {initial ? <input type="hidden" name="id" value={initial.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-4">
        <TextField label="Nome" name="name" defaultValue={initial?.name} required />
        <SelectField label="Categoria" name="category" defaultValue={initial?.category ?? "installation"} options={CATEGORY_OPTIONS} />
        <TextField label="Preço padrão (R$)" name="price" inputMode="decimal" defaultValue={initial?.price ?? "0,00"} hint="Pode ser zero (cortesia) e ajustado no pedido." />
        <SelectField label="Situação" name="status" defaultValue={initial?.status ?? "active"} options={[{ value: "active", label: "Ativo" }, { value: "inactive", label: "Inativo" }]} />
      </div>
      <TextArea label="Descrição" name="description" defaultValue={initial?.description} />
      <TextArea label="Checklist (um item por linha)" name="checklist" defaultValue={initial?.checklist.join("\n")} rows={4} />
      <SubmitButton>Salvar serviço</SubmitButton>
    </ActionForm>
  );
}

export function ExecutionForm({ id, status, notes }: { id: string; status: string; notes: string }) {
  return (
    <ActionForm action={updateExecutionAction} className="flex flex-wrap items-end gap-2 space-y-0">
      <input type="hidden" name="id" value={id} />
      <SelectField
        label="Status"
        name="status"
        defaultValue={status}
        options={[
          { value: "scheduled", label: "Agendado" },
          { value: "in_progress", label: "Em andamento" },
          { value: "done", label: "Concluído" },
          { value: "cancelled", label: "Cancelado" },
        ]}
      />
      <TextField label="Observações da execução" name="executionNotes" defaultValue={notes} className="min-w-56 flex-1" />
      <SubmitButton variant="secondary">Atualizar</SubmitButton>
    </ActionForm>
  );
}
