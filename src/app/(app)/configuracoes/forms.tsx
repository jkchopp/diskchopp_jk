"use client";

import { CepField } from "@/components/cep-field";
import { useRef, useState } from "react";
import { CnpjLookup, RegistryDiffPanel, RegistrySummary, StateRegistrationPicker, TaxIdInput, type CnpjPermissions, type LookupResult } from "@/components/cnpj-lookup";
import { useFieldError } from "@/components/forms";
import { btnCls } from "@/components/ui";
import { formatDateBR } from "@/domain/dates";
import { VERIFICATION_LABEL, type RegistryData, type RegistryField, type RegistryInfo } from "@/domain/registry";
import { formatTaxId } from "@/domain/tax-id";
import { cnpjCreditAction } from "@/app/_lib/cnpj-actions";
import { ActionForm, Checkbox, SelectField, SubmitButton, TextArea, TextField } from "@/components/forms";
import { Alert, Card } from "@/components/ui";
import { WEEKDAYS_PT } from "@/domain/dates";
import { PERMISSION_GROUPS, PERMISSIONS, type Permission } from "@/domain/permissions";
import { resetAccessAction, saveAccountAction, saveCategoryAction, saveRoleAction, saveUserAction, updateSettingsAction } from "./actions";

export type SettingsView = {
  legalName: string;
  tradeName: string;
  document: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  email: string;
  website: string;
  pixKey: string;
  pixKeyType: string;
  minMargin: string;
  boletoDefaultDays: number;
  containersEnabled: boolean;
  allowNegativeStock: boolean;
  threshold: string;
  maxInstallmentsBelow: number;
  maxInstallmentsAbove: number;
  maxInstallments: number;
  interest: string;
  creditFees: string;
  debitFee: string;
  settlementDaysCredit: number;
  settlementDaysDebit: number;
  startAddress: string;
  startLat: string;
  startLng: string;
  startTime: string;
  speedKmh: string;
  defaultServiceMinutes: number;
  contactWeekdays: number[];
  orderCutoffWeekday: number;
  orderCutoffTime: string;
  routeWeekday: number;
  logoData: string | null;
  registry: RegistryInfo | null;
};

export type CnpjSettingsInfo = { mode: string; perms: CnpjPermissions; canSeeCredit: boolean };

const WD = WEEKDAYS_PT.map((w, i) => ({ value: String(i), label: w }));

export function SettingsForm({ s, editable, cnpj }: { s: SettingsView; editable: boolean; cnpj: CnpjSettingsInfo }) {
  const [logo, setLogo] = useState<string>("");
  const [logoErr, setLogoErr] = useState<string | null>(null);
  const onFile = (file: File | undefined) => {
    setLogoErr(null);
    if (!file) return setLogo("");
    if (!["image/png", "image/jpeg"].includes(file.type)) return setLogoErr("Use PNG ou JPEG.");
    if (file.size > 300 * 1024) return setLogoErr("Arquivo acima de 300 KB.");
    const r = new FileReader();
    r.onload = () => setLogo(String(r.result));
    r.readAsDataURL(file);
  };
  return (
    <ActionForm action={updateSettingsAction}>
      <fieldset disabled={!editable} className="space-y-4">
        <Card title="Empresa">
          <div className="grid gap-3 sm:grid-cols-3">
            <TextField label="Razão social" name="legalName" defaultValue={s.legalName} required />
            <TextField label="Nome fantasia" name="tradeName" defaultValue={s.tradeName} required />
            <CompanyCnpj s={s} cnpj={cnpj} editable={editable} />
            <TextField label="Endereço" name="address" defaultValue={s.address} className="sm:col-span-2" />
            <TextField label="Cidade" name="city" defaultValue={s.city} />
            <TextField label="UF" name="state" defaultValue={s.state} maxLength={2} />
            <CepField defaultValue={s.zip} fields={{ city: "city", state: "state" }} />
            <TextField label="Telefone" name="phone" defaultValue={s.phone} />
            <TextField label="E-mail" name="email" type="email" defaultValue={s.email} />
            <TextField label="Site" name="website" defaultValue={s.website} />
          </div>
          <div className="mt-3 flex flex-wrap items-end gap-4">
            {s.logoData || logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo || s.logoData!} alt="Logotipo atual" className="h-16 w-auto rounded border bg-white p-1" />
            ) : null}
            <label className="min-w-0 max-w-full text-sm">
              <span className="mb-1 block font-medium">Logotipo (PNG/JPEG até 300 KB)</span>
              <input type="file" accept="image/png,image/jpeg" onChange={(e) => onFile(e.target.files?.[0])} className="w-full min-w-0 text-sm" />
            </label>
            <input type="hidden" name="logoData" value={logo} />
            {s.logoData ? <Checkbox label="Remover logotipo" name="removeLogo" /> : null}
          </div>
          {logoErr ? <Alert tone="red">{logoErr}</Alert> : null}
          <p className="mt-1 text-xs text-stone-500">O servidor confere a assinatura real do arquivo (não apenas a extensão).</p>
        </Card>
        <Card title="Recebimento e regras comerciais">
          <div className="grid gap-3 sm:grid-cols-4">
            <SelectField
              label="Tipo da chave PIX"
              name="pixKeyType"
              defaultValue={s.pixKeyType}
              options={[
                { value: "cnpj", label: "CNPJ" },
                { value: "cpf", label: "CPF" },
                { value: "email", label: "E-mail" },
                { value: "phone", label: "Telefone" },
                { value: "random", label: "Aleatória" },
              ]}
            />
            <TextField label="Chave PIX" name="pixKey" defaultValue={s.pixKey} className="sm:col-span-2" />
            <TextField label="Margem mínima (%)" name="minMargin" inputMode="decimal" defaultValue={s.minMargin} hint="Abaixo dela o pedido exige autorização e motivo." />
            <TextField label="Prazo padrão do boleto (dias)" name="boletoDefaultDays" type="number" min={0} max={120} defaultValue={s.boletoDefaultDays} />
            <div className="flex flex-col justify-end gap-2">
              <Checkbox label="Controlar vasilhames" name="containersEnabled" defaultChecked={s.containersEnabled} />
              <Checkbox label="Permitir estoque negativo (com alerta)" name="allowNegativeStock" defaultChecked={s.allowNegativeStock} />
            </div>
          </div>
        </Card>
        <Card title="Regras de parcelamento e taxas">
          <div className="grid gap-3 sm:grid-cols-4">
            <TextField label="Valor-limite (R$)" name="threshold" inputMode="decimal" defaultValue={s.threshold} hint="Abaixo: até N1 sem juros; a partir: até N2 sem juros." />
            <TextField label="Sem juros abaixo do limite (N1)" name="maxInstallmentsBelow" type="number" min={1} max={24} defaultValue={s.maxInstallmentsBelow} />
            <TextField label="Sem juros a partir do limite (N2)" name="maxInstallmentsAbove" type="number" min={1} max={24} defaultValue={s.maxInstallmentsAbove} />
            <TextField label="Máximo de parcelas" name="maxInstallments" type="number" min={1} max={24} defaultValue={s.maxInstallments} />
            <TextArea label="Juros repassados ao cliente (parcelas=%)" name="interest" defaultValue={s.interest} rows={4} hint="Ex.: 4=6,00 (uma por linha)" />
            <TextArea label="Taxa da operadora no crédito (parcelas=%)" name="creditFees" defaultValue={s.creditFees} rows={4} />
            <TextField label="Taxa do débito (%)" name="debitFee" inputMode="decimal" defaultValue={s.debitFee} />
            <div className="grid gap-3">
              <TextField label="Liquidação crédito (dias)" name="settlementDaysCredit" type="number" min={0} max={60} defaultValue={s.settlementDaysCredit} />
              <TextField label="Liquidação débito (dias)" name="settlementDaysDebit" type="number" min={0} max={60} defaultValue={s.settlementDaysDebit} />
            </div>
          </div>
        </Card>
        <Card title="Rotas e rotina comercial">
          <div className="grid gap-3 sm:grid-cols-4">
            <TextField label="Endereço de saída" name="startAddress" defaultValue={s.startAddress} className="sm:col-span-2" />
            <TextField label="Latitude" name="startLat" inputMode="decimal" defaultValue={s.startLat} />
            <TextField label="Longitude" name="startLng" inputMode="decimal" defaultValue={s.startLng} />
            <TextField label="Horário de saída" name="startTime" type="time" defaultValue={s.startTime} />
            <TextField label="Velocidade média (km/h)" name="speedKmh" inputMode="decimal" defaultValue={s.speedKmh} />
            <TextField label="Tempo padrão por parada (min)" name="defaultServiceMinutes" type="number" min={1} max={240} defaultValue={s.defaultServiceMinutes} />
          </div>
          <fieldset className="mt-3">
            <legend className="mb-1 text-sm font-medium">Dias de contato com pontos fixos</legend>
            <div className="flex flex-wrap gap-3">
              {WD.map((w) => (
                <Checkbox key={w.value} label={w.label} name="contactWeekdays" value={w.value} defaultChecked={s.contactWeekdays.includes(Number(w.value))} />
              ))}
            </div>
          </fieldset>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <SelectField label="Corte de pedidos (dia)" name="orderCutoffWeekday" defaultValue={String(s.orderCutoffWeekday)} options={WD} />
            <TextField label="Corte de pedidos (hora)" name="orderCutoffTime" type="time" defaultValue={s.orderCutoffTime} />
            <SelectField label="Dia da rota de pontos fixos" name="routeWeekday" defaultValue={String(s.routeWeekday)} options={WD} />
          </div>
        </Card>
        {editable ? <SubmitButton>Salvar configurações</SubmitButton> : null}
      </fieldset>
    </ActionForm>
  );
}

const ACC_KIND = [
  { value: "bank", label: "Banco" },
  { value: "cash", label: "Caixa" },
  { value: "wallet", label: "Carteira digital" },
  { value: "acquirer", label: "Operadora de cartão" },
];
const METHODS = [
  ["pix", "PIX"],
  ["cash", "Dinheiro"],
  ["debit", "Débito"],
  ["credit", "Crédito"],
  ["boleto", "Boleto"],
  ["transfer", "Transferência"],
];

export function AccountForm({ a }: { a?: { id: string; name: string; kind: string; active: boolean; openingBalance: string; isDefaultFor: string[] } }) {
  return (
    <ActionForm action={saveAccountAction} resetOnSuccess={!a} className="rounded border border-stone-200 p-3 dark:border-stone-800">
      {a ? <input type="hidden" name="id" value={a.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-4">
        <TextField label="Nome" name="name" defaultValue={a?.name} required />
        <SelectField label="Tipo" name="kind" defaultValue={a?.kind ?? "bank"} options={ACC_KIND} />
        <TextField label="Saldo inicial (R$)" name="openingBalance" inputMode="decimal" defaultValue={a?.openingBalance ?? "0,00"} />
        <div className="flex items-end">
          <Checkbox label="Ativa" name="active" defaultChecked={a?.active ?? true} />
        </div>
      </div>
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="mb-1 font-medium">Conta padrão para</legend>
        {METHODS.map(([k, l]) => (
          <Checkbox key={k} label={l} name="isDefaultFor" value={k} defaultChecked={a?.isDefaultFor.includes(k)} />
        ))}
      </fieldset>
      <SubmitButton variant={a ? "secondary" : "primary"}>{a ? "Salvar conta" : "Adicionar conta"}</SubmitButton>
    </ActionForm>
  );
}

export function CategoryForm() {
  return (
    <ActionForm action={saveCategoryAction} resetOnSuccess className="flex flex-wrap items-end gap-2 space-y-0">
      <TextField label="Nova categoria" name="name" required />
      <SelectField label="Tipo" name="kind" options={[{ value: "expense", label: "Despesa" }, { value: "income", label: "Receita" }]} />
      <SubmitButton variant="secondary">Adicionar</SubmitButton>
    </ActionForm>
  );
}

export function RoleForm({ role }: { role?: { id: string; key: string; name: string; privileged: boolean; permissions: string[] } }) {
  return (
    <ActionForm action={saveRoleAction} resetOnSuccess={!role}>
      {role ? <input type="hidden" name="id" value={role.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Nome do perfil" name="name" defaultValue={role?.name} required />
        <div className="flex items-end">
          <Checkbox label="Privilegiado (exige MFA)" name="privileged" defaultChecked={role?.privileged} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {PERMISSION_GROUPS.map((g) => (
          <fieldset key={g.prefix} className="rounded border border-stone-200 p-2 dark:border-stone-800">
            <legend className="px-1 text-sm font-semibold">{g.label}</legend>
            <div className="flex flex-col gap-1">
              {(Object.keys(PERMISSIONS) as Permission[])
                .filter((p) => p.startsWith(g.prefix))
                .map((p) => (
                  <Checkbox key={p} label={PERMISSIONS[p]} name="permissions" value={p} defaultChecked={role?.permissions.includes(p)} />
                ))}
            </div>
          </fieldset>
        ))}
      </div>
      <TextField label="Motivo da alteração" name="reason" required minLength={3} />
      <SubmitButton>{role ? "Salvar perfil" : "Criar perfil"}</SubmitButton>
    </ActionForm>
  );
}

export function UserForm({ roles, u }: { roles: { value: string; label: string }[]; u?: { id: string; name: string; email: string; sector: string; jobTitle: string; roleId: string } }) {
  const [invite, setInvite] = useState<{ link?: string; emailed?: boolean } | null>(null);
  return (
    <ActionForm action={saveUserAction} resetOnSuccess={!u} onSuccess={(d) => setInvite(u ? null : (d as { inviteLink?: string; emailed?: boolean }))}>
      {u ? <input type="hidden" name="id" value={u.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-5">
        <TextField label="Nome" name="name" defaultValue={u?.name} required />
        <TextField label="E-mail" name="email" type="email" defaultValue={u?.email} required />
        <TextField label="Setor" name="sector" defaultValue={u?.sector} />
        <TextField label="Cargo" name="jobTitle" defaultValue={u?.jobTitle} />
        <SelectField label="Perfil" name="roleId" defaultValue={u?.roleId} placeholder={u ? undefined : "Selecione"} options={roles} required />
      </div>
      <SubmitButton variant={u ? "secondary" : "primary"}>{u ? "Salvar" : "Convidar"}</SubmitButton>
      {invite ? (
        invite.emailed ? (
          <Alert tone="green">Convite enviado por e-mail.</Alert>
        ) : invite.link ? (
          <Alert tone="blue">
            Convite criado (modo local, sem envio de e-mail). Entregue o link ao usuário por canal seguro; ele expira em 72 h e só pode ser usado uma vez:{" "}
            <code className="break-all">{invite.link}</code>
          </Alert>
        ) : null
      ) : null}
    </ActionForm>
  );
}

/** Redefinição de acesso: no modo local mostra o link ao administrador (sem envio de e-mail). */
export function ResetAccess({ userId }: { userId: string }) {
  const [res, setRes] = useState<{ link?: string; emailed: boolean } | null>(null);
  return (
    <ActionForm action={resetAccessAction} onSuccess={(d) => setRes(d as { link?: string; emailed: boolean })} className="space-y-1">
      <input type="hidden" name="userId" value={userId} />
      <SubmitButton variant="ghost" pendingLabel="Gerando…">
        Redefinir acesso
      </SubmitButton>
      {res ? res.emailed ? <Alert tone="green">E-mail de redefinição enviado.</Alert> : res.link ? <Alert tone="blue">Link (válido por 2 h, uso único): <code className="break-all">{res.link}</code></Alert> : null : null}
    </ActionForm>
  );
}

const MODE_LABEL: Record<string, string> = { commercial: "Comercial (CNPJá com chave)", public: "Pública (CNPJá aberta)", mock: "Simulado (dados fictícios)", disabled: "Desativada" };

// Campos do formulário da empresa ↔ campos da consulta.
const SETTINGS_MAP: Partial<Record<RegistryField, string>> = { legalName: "legalName", name: "tradeName", street: "address", city: "city", state: "state", zip: "zip", phone: "phone", email: "email" };

/** Endereço da empresa é um texto único: monta logradouro, número, complemento e bairro. */
function settingsView(d: RegistryData): RegistryData {
  const a = d.address;
  const line = [[a.street, a.number].filter(Boolean).join(", "), a.complement, a.district].filter(Boolean).join(" - ");
  return { ...d, address: { ...a, street: line || null, number: null, complement: null, district: null } };
}

function CompanyCnpj({ s, cnpj, editable }: { s: SettingsView; cnpj: CnpjSettingsInfo; editable: boolean }) {
  const [doc, setDoc] = useState(s.document ? formatTaxId(s.document) : "");
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [current, setCurrent] = useState<Partial<Record<RegistryField, string>>>({});
  const [ie, setIe] = useState("");
  const [credit, setCredit] = useState<string | null>(null);
  const anchor = useRef<HTMLInputElement>(null);
  const fieldError = useFieldError("document");
  const form = () => anchor.current?.closest("form") ?? null;
  const get = (name: string) => ((form()?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? "");
  return (
    <div className="space-y-2 sm:col-span-3">
      <input ref={anchor} type="hidden" name="registryLookupId" value={lookup?.lookupId ?? ""} />
      <input type="hidden" name="stateRegistration" value={ie} />
      <div className="grid gap-3 sm:grid-cols-3">
        <TaxIdInput name="document" value={doc} onChange={setDoc} kind="cnpj" error={fieldError} />
        <p className="self-end pb-2 text-xs text-stone-500 sm:col-span-2">
          {s.registry ? VERIFICATION_LABEL[s.registry.verification] : s.document ? "Não consultado" : ""}
          {s.registry?.lookedUpAt ? ` · consultado em ${formatDateBR(s.registry.lookedUpAt.slice(0, 10))}` : ""}
          {s.registry?.needsReview ? ` · situação: ${s.registry.status?.text ?? "revisar"}` : ""}
          {" · "}Consulta de CNPJ: {MODE_LABEL[cnpj.mode] ?? cnpj.mode}
        </p>
      </div>
      {editable ? (
        <CnpjLookup
          taxId={doc}
          context="settings"
          perms={cnpj.perms}
          onReset={() => setLookup(null)}
          onResult={(r) => {
            setCurrent(Object.fromEntries(Object.entries(SETTINGS_MAP).map(([k, name]) => [k, get(name!)])));
            setLookup(r);
          }}
        />
      ) : null}
      {lookup ? (
        <>
          <RegistrySummary r={lookup} />
          <RegistryDiffPanel
            key={lookup.lookupId}
            current={current}
            data={settingsView(lookup.data)}
            fields={Object.keys(SETTINGS_MAP) as RegistryField[]}
            defaultUnchecked={["name", "phone", "email"]}
            labels={{ street: "Endereço" }}
            onApply={(v) => {
              const f = form();
              if (!f) return;
              for (const [k, val] of Object.entries(v)) {
                const el = f.elements.namedItem(SETTINGS_MAP[k as RegistryField]!) as HTMLInputElement | null;
                if (el && val) el.value = val;
              }
            }}
          />
          {lookup.purpose === "fiscal" ? <StateRegistrationPicker data={lookup.data} value={ie} onChange={setIe} /> : null}
          <p className="text-xs text-stone-500">Nada é gravado até você clicar em salvar as configurações.</p>
        </>
      ) : null}
      {cnpj.canSeeCredit ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={btnCls("ghost")}
            onClick={async () => {
              setCredit("Consultando saldo…");
              const r = await cnpjCreditAction();
              if (!r.ok) return setCredit(r.error);
              const d = r.data as { total: number | null; parts: Record<string, number>; error?: string; cached: boolean };
              setCredit(d.error ?? `Saldo: ${d.total ?? "não informado"}${Object.keys(d.parts).length > 1 ? ` (${Object.entries(d.parts).map(([k, v]) => `${k}: ${v}`).join(", ")})` : ""}${d.cached ? " · em cache (1 min)" : ""}`);
            }}
          >
            Ver saldo de créditos CNPJá
          </button>
          {credit ? <span className="text-xs text-stone-500">{credit}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
