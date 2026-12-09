"use client";

import { useMemo, useState } from "react";
import { ActionForm, Checkbox, SelectField, SubmitButton, TextArea, TextField } from "@/components/forms";
import { addInteractionAction, saveCrmTaskAction, setPricesAction } from "../actions";

type Prod = { id: string; label: string; liters: number[] };

export function PriceForm({ customerId, products }: { customerId: string; products: Prod[] }) {
  const [pid, setPid] = useState(products[0]?.id ?? "");
  const liters = useMemo(() => products.find((p) => p.id === pid)?.liters ?? [], [pid, products]);
  return (
    <ActionForm action={setPricesAction} resetOnSuccess>
      <input type="hidden" name="customerId" value={customerId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField label="Produto" name="productId" value={pid} onChange={(e) => setPid(e.target.value)} options={products.map((p) => ({ value: p.id, label: p.label }))} />
        <TextField label="Preço por litro (R$)" name="price" inputMode="decimal" placeholder="10,0000" required />
        <SelectField
          label="Tipo de regra"
          name="kind"
          options={[
            { value: "product", label: "Preço do cliente por litro (vale para as litragens marcadas)" },
            { value: "variant", label: "Exceção da litragem (prioridade maior)" },
          ]}
        />
      </div>
      <fieldset className="flex flex-wrap gap-3" key={pid}>
        <legend className="mb-1 text-sm font-medium">Litragens</legend>
        {liters.map((l) => (
          <Checkbox key={l} name="liters" label={`${l} L`} defaultChecked value={String(l)} />
        ))}
      </fieldset>
      <TextField label="Motivo da negociação" name="reason" required minLength={3} />
      <SubmitButton>Salvar preços</SubmitButton>
    </ActionForm>
  );
}

export function InteractionForm({ customerId }: { customerId: string }) {
  const [kind, setKind] = useState("call");
  return (
    <ActionForm action={addInteractionAction} resetOnSuccess>
      <input type="hidden" name="customerId" value={customerId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField
          label="Tipo"
          name="kind"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          options={[
            { value: "call", label: "Ligação" },
            { value: "whatsapp", label: "WhatsApp" },
            { value: "visit", label: "Visita" },
            { value: "email", label: "E-mail" },
            { value: "note", label: "Anotação" },
            { value: "occurrence", label: "Ocorrência" },
          ]}
        />
        <TextField label="Próxima ação" name="nextAction" />
        <TextField label="Próximo contato" name="nextContactDate" type="date" />
      </div>
      <TextArea label="Resumo" name="summary" required />
      {kind === "visit" ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField label="Entregue" name="visitDelivered" />
          <TextField label="Recolhido" name="visitCollected" />
          <TextField label="Deixado no local" name="visitLeft" />
        </div>
      ) : null}
      <SubmitButton>Registrar</SubmitButton>
    </ActionForm>
  );
}

export function TaskForm({ customerId, people }: { customerId: string; people: { id: string; name: string }[] }) {
  return (
    <ActionForm action={saveCrmTaskAction} resetOnSuccess>
      <input type="hidden" name="customerId" value={customerId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Tarefa" name="title" required />
        <TextField label="Data" name="dueDate" type="date" required />
        <SelectField label="Responsável" name="assignedTo" placeholder="Eu mesmo" options={people.map((p) => ({ value: p.id, label: p.name }))} />
      </div>
      <SubmitButton>Criar tarefa</SubmitButton>
    </ActionForm>
  );
}
