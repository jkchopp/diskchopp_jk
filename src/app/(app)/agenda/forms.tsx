"use client";

import { useState } from "react";
import { ActionForm, ConfirmAction, SelectField, SubmitButton, TextArea, TextField } from "@/components/forms";
import { btnCls } from "@/components/ui";
import { SearchSelectField, type SearchOption } from "@/components/search-select";
import { TASK_KIND_LABEL } from "@/domain/labels";
import { completeTaskAction, fixAddressAction, reorderRouteAction, saveTaskAction } from "./actions";

type Opt = { value: string; label: string };

export function TaskForm({ people, customers, date }: { people: Opt[]; customers: SearchOption[]; date: string }) {
  return (
    <ActionForm action={saveTaskAction} resetOnSuccess>
      <div className="grid gap-3 sm:grid-cols-4">
        <SelectField label="Tipo" name="kind" options={Object.entries(TASK_KIND_LABEL).map(([value, label]) => ({ value, label }))} />
        <TextField label="Título" name="title" required className="sm:col-span-2" />
        <SearchSelectField label="Cliente" name="customerId" placeholder="—" emptyLabel="Nenhum" options={customers} />
        <SelectField label="Responsável" name="assignedTo" placeholder="Sem responsável" options={people} />
        <TextField label="Data" name="scheduledDate" type="date" defaultValue={date} required />
        <TextField label="Janela início" name="windowStart" type="time" />
        <TextField label="Janela fim" name="windowEnd" type="time" />
        <TextField label="Duração (min)" name="durationMin" type="number" min={1} max={600} defaultValue={20} />
        <SelectField label="Prioridade" name="priority" options={[0, 1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 0 ? "Normal" : `Alta ${n}` }))} />
      </div>
      <details>
        <summary className="cursor-pointer text-sm">Endereço diferente do cadastro do cliente</summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-4">
          <TextField label="Logradouro" name="street" />
          <TextField label="Número" name="number" />
          <TextField label="Bairro" name="district" />
          <TextField label="Cidade" name="city" />
          <TextField label="UF" name="state" maxLength={2} />
          <TextField label="Latitude" name="lat" inputMode="decimal" />
          <TextField label="Longitude" name="lng" inputMode="decimal" />
        </div>
      </details>
      <TextArea label="Observações" name="notes" />
      <SubmitButton>Criar tarefa</SubmitButton>
    </ActionForm>
  );
}

/** Registro de realização ou ocorrência (botões grandes para uso no celular). */
export function CompleteTask({ id, visit }: { id: string; visit?: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
      <ConfirmAction action={completeTaskAction} label="✓ Realizada" variant="primary" confirmLabel="Registrar" title="Registrar realização" hidden={{ id, outcome: "done" }}>
        {visit ? (
          <div className="grid gap-2">
            <TextField label="Entregue" name="visitDelivered" />
            <TextField label="Recolhido" name="visitCollected" />
            <TextField label="Deixado no local" name="visitLeft" />
          </div>
        ) : null}
        <TextArea label="Observações (opcional)" name="notes" />
      </ConfirmAction>
      <ConfirmAction action={completeTaskAction} label="Ocorrência" variant="danger" confirmLabel="Registrar ocorrência" title="Registrar ocorrência" hidden={{ id, outcome: "failed" }}>
        <TextArea label="O que aconteceu?" name="notes" required />
      </ConfirmAction>
    </div>
  );
}

export function FixAddress({ id, address }: { id: string; address: { street?: string; number?: string; district?: string; city?: string; state?: string; lat?: number | null; lng?: number | null } }) {
  return (
    <ConfirmAction action={fixAddressAction} label="Corrigir endereço" variant="secondary" confirmLabel="Salvar" title="Corrigir endereço da parada" hidden={{ id }}>
      <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2">
        <TextField label="Logradouro" name="street" defaultValue={address.street} />
        <TextField label="Número" name="number" defaultValue={address.number} />
        <TextField label="Bairro" name="district" defaultValue={address.district} />
        <TextField label="Cidade" name="city" defaultValue={address.city} />
        <TextField label="UF" name="state" defaultValue={address.state} maxLength={2} />
        <span />
        <TextField label="Latitude" name="lat" inputMode="decimal" defaultValue={address.lat ?? ""} required />
        <TextField label="Longitude" name="lng" inputMode="decimal" defaultValue={address.lng ?? ""} required />
      </div>
    </ConfirmAction>
  );
}

type Stop = { id: string; label: string; detail: string; locked: boolean; conflict: boolean; pending: boolean };

/** Reordenação manual com travas; salva a sequência informada. */
export function RouteEditor({ date, driverId, stops, editable }: { date: string; driverId: string; stops: Stop[]; editable: boolean }) {
  const [list, setList] = useState(stops);
  const [locked, setLocked] = useState<string[]>(stops.filter((s) => s.locked).map((s) => s.id));
  const move = (i: number, d: -1 | 1) =>
    setList((l) => {
      const j = i + d;
      if (j < 0 || j >= l.length) return l;
      const n = [...l];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  const dirty = list.map((s) => s.id).join() !== stops.map((s) => s.id).join() || locked.slice().sort().join() !== stops.filter((s) => s.locked).map((s) => s.id).sort().join();
  return (
    <ActionForm action={reorderRouteAction}>
      <input type="hidden" name="date" value={date} />
      <input type="hidden" name="driverId" value={driverId} />
      <input type="hidden" name="order" value={JSON.stringify(list.map((s) => s.id))} />
      <input type="hidden" name="locked" value={JSON.stringify(locked)} />
      <ol className="divide-y divide-stone-200 dark:divide-stone-800">
        {list.map((s, i) => (
          <li key={s.id} className={`flex items-start gap-2 py-2 ${s.conflict ? "bg-red-50 dark:bg-red-950/30" : s.pending ? "bg-amber-50 dark:bg-amber-950/30" : ""}`}>
            <span className="w-6 pt-1 text-right font-semibold tabular">{i + 1}</span>
            <div className="flex-1">
              <div className="font-medium">{s.label}</div>
              <div className="text-xs text-stone-600 dark:text-stone-400">{s.detail}</div>
            </div>
            {editable ? (
              <div className="flex items-center gap-1">
                <label className="flex items-center gap-1 text-xs">
                  <input type="checkbox" checked={locked.includes(s.id)} onChange={(e) => setLocked((l) => (e.target.checked ? [...l, s.id] : l.filter((x) => x !== s.id)))} />
                  travar
                </label>
                <button type="button" className={btnCls("ghost")} onClick={() => move(i, -1)} aria-label={`Subir ${s.label}`} disabled={i === 0}>
                  ↑
                </button>
                <button type="button" className={btnCls("ghost")} onClick={() => move(i, 1)} aria-label={`Descer ${s.label}`} disabled={i === list.length - 1}>
                  ↓
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ol>
      {editable && dirty ? <SubmitButton>Salvar ordem manual</SubmitButton> : null}
    </ActionForm>
  );
}
