"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CnpjLookup, RegistryDiffPanel, RegistrySummary, StateRegistrationPicker, TaxIdInput, type CnpjPermissions, type LookupResult } from "@/components/cnpj-lookup";
import { useFieldError } from "@/components/forms";
import { btnCls, inputCls } from "@/components/ui";
import { formatDateBR } from "@/domain/dates";
import { VERIFICATION_LABEL, type RegistryField, type RegistryInfo } from "@/domain/registry";
import { formatTaxId, taxIdKind } from "@/domain/tax-id";
import { FUNNEL_STAGES, PARTNERSHIP_STAGES } from "@/domain/labels";
import { WEEKDAYS_PT } from "@/domain/dates";
import { CepField } from "@/components/cep-field";
import { ActionForm, SelectField, SubmitButton, TextArea, TextField } from "@/components/forms";
import { saveCustomerAction } from "./actions";

type Resp = { name?: string; document?: string; phone?: string; email?: string; address?: Record<string, string | undefined> };
type C = Record<string, unknown> & { address?: Record<string, unknown>; contacts?: { name?: string; role?: string; phone?: string }[]; routeDays?: number[]; responsible?: Resp | null };

function initialPersonType(c: C | null, kind: string): "pf" | "pj" {
  const doc = String(c?.document ?? "");
  const k = taxIdKind(doc);
  return k === "cpf" ? "pf" : doc || kind === "fixed" ? "pj" : "pf";
}

export function CustomerForm({ c, people, sellers = [], cnpjPerms }: { c: C | null; people: { id: string; name: string }[]; sellers?: { id: string; name: string }[]; cnpjPerms: CnpjPermissions }) {
  const [kind, setKind] = useState(String(c?.kind ?? "fixed"));
  const [personType, setPersonType] = useState<"pf" | "pj">(() => initialPersonType(c, String(c?.kind ?? "fixed")));
  const isPj = personType === "pj";
  const r = (c?.responsible ?? {}) as Resp;
  const ra = r.address ?? {};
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
        <DocumentSection c={c} personType={personType} setPersonType={setPersonType} cnpjPerms={cnpjPerms} />
        <TextField label="Telefone" name="phone" inputMode="tel" defaultValue={s("phone")} />
        <TextField label="E-mail" name="email" type="email" defaultValue={s("email")} />
        <SelectField label="Responsável comercial" name="salesOwnerId" defaultValue={s("salesOwnerId")} placeholder="—" options={people.map((p) => ({ value: p.id, label: p.name }))} />
        <SelectField
          label="Vendedor (indicação)"
          name="sellerId"
          defaultValue={s("sellerId")}
          placeholder="Nenhum"
          options={sellers.map((p) => ({ value: p.id, label: p.name }))}
          hint={sellers.length ? "Opcional: quem trouxe o cliente. Sai no PDF do pedido e entra na comissão." : "Cadastre vendedores em Clientes › Vendedores."}
        />
      </fieldset>
      <fieldset className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3 sm:grid-cols-6">
        <legend className="mb-2 text-sm font-semibold">{isPj ? "Endereço da empresa" : "Endereço de residência"}</legend>
        <CepField defaultValue={String(a.zip ?? "")} className="min-[400px]:col-span-2 sm:col-span-2" />
        <TextField label="Rua" name="street" defaultValue={String(a.street ?? "")} className="min-[400px]:col-span-2 sm:col-span-3" />
        <TextField label="Número" name="number" defaultValue={String(a.number ?? "")} />
        <TextField label="Complemento" name="complement" defaultValue={String(a.complement ?? "")} className="min-[400px]:col-span-2" />
        <TextField label="Bairro" name="district" defaultValue={String(a.district ?? "")} className="min-[400px]:col-span-2" />
        <TextField label="Cidade" name="city" defaultValue={String(a.city ?? "")} className="min-[400px]:col-span-2" />
        <TextField label="UF" name="state" maxLength={2} defaultValue={String(a.state ?? "")} />
        <TextField label="Latitude" name="lat" inputMode="decimal" defaultValue={a.lat === null || a.lat === undefined ? "" : String(a.lat)} hint="Vem aproximada pelo CEP; pode ajustar" />
        <TextField label="Longitude" name="lng" inputMode="decimal" defaultValue={a.lng === null || a.lng === undefined ? "" : String(a.lng)} />
      </fieldset>
      <input type="hidden" name="respShown" value="1" />
      {isPj ? (
        <>
          <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <legend className="mb-2 text-sm font-semibold">Responsável pela empresa</legend>
            <TextField label="Nome do responsável" name="respName" defaultValue={r.name ?? ""} className="sm:col-span-2" />
            <TextField label="CPF do responsável" name="respDocument" inputMode="numeric" defaultValue={r.document ? formatTaxId(r.document) : ""} />
            <TextField label="Telefone do responsável" name="respPhone" inputMode="tel" defaultValue={r.phone ?? ""} />
            <TextField label="E-mail do responsável" name="respEmail" type="email" defaultValue={r.email ?? ""} className="sm:col-span-2" />
          </fieldset>
          <fieldset className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3 sm:grid-cols-6">
            <legend className="mb-2 text-sm font-semibold">Endereço do responsável</legend>
            <CepField
              name="respZip"
              defaultValue={ra.zip ?? ""}
              className="min-[400px]:col-span-2 sm:col-span-2"
              fields={{ street: "respStreet", district: "respDistrict", city: "respCity", state: "respState" }}
            />
            <TextField label="Rua" name="respStreet" defaultValue={ra.street ?? ""} className="min-[400px]:col-span-2 sm:col-span-3" />
            <TextField label="Número" name="respNumber" defaultValue={ra.number ?? ""} />
            <TextField label="Complemento" name="respComplement" defaultValue={ra.complement ?? ""} className="min-[400px]:col-span-2" />
            <TextField label="Bairro" name="respDistrict" defaultValue={ra.district ?? ""} className="min-[400px]:col-span-2" />
            <TextField label="Cidade" name="respCity" defaultValue={ra.city ?? ""} className="min-[400px]:col-span-2" />
            <TextField label="UF" name="respState" maxLength={2} defaultValue={ra.state ?? ""} />
          </fieldset>
        </>
      ) : null}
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

const FORM_FIELDS: RegistryField[] = ["legalName", "name", "phone", "email"];
const ADDRESS_KEYS = ["street", "number", "complement", "district", "city", "state", "zip"] as const;

function formOf(el: HTMLElement | null): HTMLFormElement | null {
  return el?.closest("form") ?? null;
}
function getField(form: HTMLFormElement, name: string): string {
  const el = form.elements.namedItem(name) as HTMLInputElement | null;
  return el?.value ?? "";
}
/** Altera o campo do formulário (não salva: salvar continua sendo a confirmação do usuário). */
function setField(form: HTMLFormElement, name: string, value: string) {
  const el = form.elements.namedItem(name) as HTMLInputElement | null;
  if (el) el.value = value;
}

/**
 * Documento + consulta de CNPJ. Botão só em modo PJ (CNPJ); CPF segue o fluxo
 * manual. Novo cadastro: preenche campos vazios. Cadastro existente: comparativo
 * por campo. O endereço da consulta vai para o endereço cadastral; o de
 * entrega só muda pela ação explícita "usar também como endereço de entrega".
 */
function DocumentSection({
  c,
  personType,
  setPersonType,
  cnpjPerms,
}: {
  c: C | null;
  personType: "pf" | "pj";
  setPersonType: (v: "pf" | "pj") => void;
  cnpjPerms: CnpjPermissions;
}) {
  const router = useRouter();
  const initialDoc = String(c?.document ?? "");
  const [doc, setDoc] = useState(initialDoc ? formatTaxId(initialDoc) : "");
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [current, setCurrent] = useState<Partial<Record<RegistryField, string>>>({});
  const [applyRegistered, setApplyRegistered] = useState(true);
  const [ie, setIe] = useState("");
  const [deliveryCopied, setDeliveryCopied] = useState(false);
  const anchor = useRef<HTMLInputElement>(null);
  const fieldError = useFieldError("document");
  const isPj = personType === "pj";
  const registry = (c?.registry ?? null) as RegistryInfo | null;

  return (
    <>
      <input ref={anchor} type="hidden" name="personType" value={personType} />
      <input type="hidden" name="registryLookupId" value={lookup?.lookupId ?? ""} />
      <input type="hidden" name="applyRegisteredAddress" value={applyRegistered ? "true" : "false"} />
      <input type="hidden" name="stateRegistration" value={ie} />
      <div>
        <label htmlFor="personType-select" className="mb-1 block text-sm font-medium">
          Pessoa
        </label>
        <select
          id="personType-select"
          className={inputCls}
          value={personType}
          onChange={(e) => {
            setPersonType(e.target.value as "pf" | "pj");
            setDoc("");
            setLookup(null);
          }}
        >
          <option value="pj">Jurídica (CNPJ)</option>
          <option value="pf">Física (CPF)</option>
        </select>
      </div>
      <TaxIdInput name="document" value={doc} onChange={setDoc} kind={isPj ? "cnpj" : "cpf"} error={fieldError} />
      {registry ? (
        <p className="self-end pb-2 text-xs text-stone-500">
          {VERIFICATION_LABEL[registry.verification]}
          {registry.lookedUpAt ? ` · consultado em ${formatDateBR(registry.lookedUpAt.slice(0, 10))}` : ""}
          {registry.needsReview ? " · situação para revisão" : ""}
        </p>
      ) : (
        <span />
      )}
      {isPj ? (
        <div className="space-y-2 sm:col-span-3">
          <CnpjLookup
            taxId={doc}
            perms={cnpjPerms}
            excludeCustomerId={c?.id ? String(c.id) : null}
            onReset={() => setLookup(null)}
            onUseExisting={(x) => router.push(`/clientes/${x.id}`)}
            onResult={(r) => {
              const form = formOf(anchor.current);
              if (!form) return;
              const cur = Object.fromEntries(FORM_FIELDS.map((f) => [f, getField(form, f)])) as Partial<Record<RegistryField, string>>;
              if (!c?.id) {
                // Novo cadastro: preenche só o que está vazio; tudo continua editável.
                const fill: Partial<Record<RegistryField, string>> = { legalName: r.data.name ?? undefined, name: r.data.alias ?? r.data.name ?? undefined, phone: r.data.phones[0], email: r.data.emails[0] };
                for (const f of FORM_FIELDS) if (!cur[f]?.trim() && fill[f]) {
                  setField(form, f, fill[f]!);
                  cur[f] = fill[f];
                }
              }
              setCurrent(cur);
              setDeliveryCopied(false);
              setLookup(r);
            }}
          />
          {lookup ? (
            <>
              <RegistrySummary r={lookup} />
              <RegistryDiffPanel
                key={lookup.lookupId}
                current={current}
                data={lookup.data}
                fields={FORM_FIELDS}
                defaultUnchecked={c?.id ? ["name", "phone", "email"] : ["phone", "email"]}
                onApply={(v) => {
                  const form = formOf(anchor.current);
                  if (form) for (const [k, val] of Object.entries(v)) if (val) setField(form, k, val);
                }}
              />
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-brand-700" checked={applyRegistered} onChange={(e) => setApplyRegistered(e.target.checked)} />
                Gravar o endereço da consulta como endereço cadastral
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={btnCls("secondary")}
                  onClick={() => {
                    const form = formOf(anchor.current);
                    if (!form) return;
                    for (const k of ADDRESS_KEYS) {
                      const v = lookup.data.address[k];
                      if (v) setField(form, k, v);
                    }
                    setDeliveryCopied(true);
                  }}
                >
                  Usar como endereço da empresa
                </button>
                {deliveryCopied ? <span className="text-xs text-stone-500">Endereço copiado para o formulário. Confira coordenadas e salve.</span> : null}
              </div>
              {lookup.purpose === "fiscal" ? <StateRegistrationPicker data={lookup.data} value={ie} onChange={setIe} /> : null}
            </>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
