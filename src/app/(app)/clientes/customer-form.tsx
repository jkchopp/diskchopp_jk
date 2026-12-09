"use client";

import { useState } from "react";
import { FUNNEL_STAGES, PARTNERSHIP_STAGES } from "@/domain/labels";
import { WEEKDAYS_PT } from "@/domain/dates";
import { ActionForm, SelectField, SubmitButton, TextArea, TextField } from "@/components/forms";
import { saveCustomerAction } from "./actions";

type C = Record<string, unknown> & { address?: Record<string, unknown>; contacts?: { name?: string; role?: string; phone?: string }[]; routeDays?: number[] };

export function CustomerForm({ c, people }: { c: C | null; people: { id: string; name: string }[] }) {
  const [kind, setKind] = useState(String(c?.kind ?? "fixed"));
  const a = (c?.address ?? {}) as Record<string, string | number | null>;
  const contact = c?.contacts?.[0] ?? {};
  const s = (k: string) => (c?.[k] as string | null | undefined) ?? "";
  return (
    <ActionForm action={saveCustomerAction} idempotent={false} className="space-y-5">
      {c?.id ? <input type="hidden" name="id" value={String(c.id)} /> : null}
      <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold">Identificação</legend>
        <SelectField label="Tipo" name="kind" value={kind} onChange={(e) => setKind(e.target.value)} options={[{ value: "fixed", label: "Ponto fixo" }, { value: "event", label: "Eventual" }]} />
        <TextField label="Nome / fantasia" name="name" defaultValue={s("name")} required className="sm:col-span-2" />
        <TextField label="Razão social" name="legalName" defaultValue={s("legalName")} className="sm:col-span-2" />
        <TextField label="CPF/CNPJ" name="document" defaultValue={s("document")} />
        <TextField label="Telefone" name="phone" inputMode="tel" defaultValue={s("phone")} />
        <TextField label="E-mail" name="email" type="email" defaultValue={s("email")} />
        <SelectField label="Responsável comercial" name="salesOwnerId" defaultValue={s("salesOwnerId")} placeholder="—" options={people.map((p) => ({ value: p.id, label: p.name }))} />
      </fieldset>
      <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-6">
        <legend className="mb-2 text-sm font-semibold">Endereço</legend>
        <TextField label="Rua" name="street" defaultValue={String(a.street ?? "")} className="col-span-2 sm:col-span-3" />
        <TextField label="Número" name="number" defaultValue={String(a.number ?? "")} />
        <TextField label="Complemento" name="complement" defaultValue={String(a.complement ?? "")} className="col-span-2" />
        <TextField label="Bairro" name="district" defaultValue={String(a.district ?? "")} className="col-span-2" />
        <TextField label="Cidade" name="city" defaultValue={String(a.city ?? "")} className="col-span-2" />
        <TextField label="UF" name="state" maxLength={2} defaultValue={String(a.state ?? "")} />
        <TextField label="CEP" name="zip" defaultValue={String(a.zip ?? "")} />
        <TextField label="Latitude" name="lat" inputMode="decimal" defaultValue={a.lat === null || a.lat === undefined ? "" : String(a.lat)} hint="Sem geocodificador: informe ou deixe em branco" />
        <TextField label="Longitude" name="lng" inputMode="decimal" defaultValue={a.lng === null || a.lng === undefined ? "" : String(a.lng)} />
      </fieldset>
      <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold">Contato e operação</legend>
        <TextField label="Contato" name="contactName" defaultValue={contact.name ?? ""} />
        <TextField label="Função" name="contactRole" defaultValue={contact.role ?? ""} />
        <TextField label="Telefone do contato" name="contactPhone" defaultValue={contact.phone ?? ""} />
        <TextField label="Horário de atendimento" name="serviceHours" defaultValue={s("serviceHours")} />
        <TextField label="Condições de pagamento" name="paymentTerms" defaultValue={s("paymentTerms")} />
        <SelectField label="Situação comercial" name="commercialStatus" defaultValue={s("commercialStatus") || "active"} options={[{ value: "active", label: "Ativo" }, { value: "prospect", label: "Prospecção" }, { value: "inactive", label: "Inativo" }]} />
        {kind === "fixed" ? (
          <div className="sm:col-span-3">
            <span className="text-sm font-medium">Dias de rota</span>
            <div className="mt-1 flex flex-wrap gap-3">
              {WEEKDAYS_PT.map((d, i) => (
                <label key={i} className="flex items-center gap-1 text-sm">
                  <input type="checkbox" name="routeDays" value={i} defaultChecked={(c?.routeDays ?? [5]).includes(i)} className="accent-brand-700" /> {d}
                </label>
              ))}
            </div>
          </div>
        ) : null}
      </fieldset>
      <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold">Relacionamento</legend>
        {kind === "fixed" ? (
          <SelectField label="Etapa da parceria" name="partnershipStage" defaultValue={s("partnershipStage") || "active"} options={PARTNERSHIP_STAGES.map((p) => ({ value: p.key, label: p.label }))} />
        ) : (
          <>
            <SelectField label="Etapa do funil" name="funnelStage" defaultValue={s("funnelStage") || "new"} options={FUNNEL_STAGES.map((p) => ({ value: p.key, label: p.label }))} />
            <TextField label="Origem do contato" name="leadSource" defaultValue={s("leadSource")} />
            <TextField label="Motivo de perda" name="lossReason" defaultValue={s("lossReason")} />
          </>
        )}
        <TextField label="Próximo contato" name="nextContactDate" type="date" defaultValue={s("nextContactDate")} />
        <TextField label="Próxima ação" name="nextAction" defaultValue={s("nextAction")} className="sm:col-span-2" />
        <TextArea label="Observações" name="notes" defaultValue={s("notes")} className="sm:col-span-3" />
      </fieldset>
      <SubmitButton>Salvar cliente</SubmitButton>
    </ActionForm>
  );
}
