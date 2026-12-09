"use client";

import { useEffect, useRef, useState } from "react";
import { checkTaxId, cleanTaxId, formatCnpj, maskTaxIdInput, type TaxIdKind } from "@/domain/tax-id";
import {
  isActiveStatus,
  REGISTRY_FIELD_LABEL,
  registryDiff,
  type FieldDiff,
  type RegistryData,
  type RegistryField,
} from "@/domain/registry";
import { formatDateBR } from "@/domain/dates";
import { cnpjLookupAction } from "@/app/_lib/cnpj-actions";
import { Alert, Badge, btnCls, cx, inputCls } from "./ui";

// ─────────── Tipos compartilhados ───────────

export interface ExistingCustomer {
  id: string;
  name: string;
  legalName: string;
  kind: string;
  document: string;
  phone: string;
  email: string;
  address: Record<string, unknown>;
  registeredAddress: Record<string, unknown>;
}

export interface LookupResult {
  lookupId: string;
  data: RegistryData;
  reused: boolean;
  lookedUpAt: string;
  mode: string;
  cost: number | null;
  needsReview: boolean;
  purpose: "basic" | "fiscal" | "online";
}

export interface CnpjPermissions {
  /** customers.registry_lookup (ou settings.edit no contexto de configurações). */
  lookup: boolean;
  /** customers.registry_paid: dados fiscais e atualização online. */
  paid: boolean;
  /** customers.edit: atualizar cadastro existente. */
  updateExisting: boolean;
}

type Status =
  | { s: "idle" }
  | { s: "loading"; purpose: LookupResult["purpose"] }
  | { s: "existing"; customers: ExistingCustomer[]; canUpdate: boolean }
  | { s: "error"; message: string; code: string; retryAfterSec: number | null }
  | { s: "done"; result: LookupResult };

// ─────────── Campo de documento com máscara (CPF/CNPJ) ───────────

export function TaxIdInput({
  value,
  onChange,
  kind,
  id,
  name,
  error,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  kind: TaxIdKind | null;
  id?: string;
  name?: string;
  error?: string | null;
  label?: string;
}) {
  const v = cleanTaxId(value);
  const complete = kind === "cnpj" ? v.length === 14 : kind === "cpf" ? v.length === 11 : v.length === 11 || v.length === 14;
  const check = complete ? checkTaxId(value, kind ?? undefined) : null;
  const msg = error ?? (check && !check.ok ? check.message : null);
  const fid = id ?? name ?? "document";
  return (
    <div>
      <label htmlFor={fid} className="mb-1 block text-sm font-medium">
        {label ?? (kind === "cnpj" ? "CNPJ" : kind === "cpf" ? "CPF" : "CPF/CNPJ")}
      </label>
      <input
        id={fid}
        name={name}
        className={inputCls}
        value={value}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="characters"
        placeholder={kind === "cpf" ? "000.000.000-00" : kind === "cnpj" ? "00.000.000/0000-00" : ""}
        aria-invalid={!!msg}
        aria-describedby={msg ? `${fid}-err` : undefined}
        onChange={(e) => onChange(maskTaxIdInput(e.target.value, kind))}
      />
      {msg ? (
        <p id={`${fid}-err`} className="mt-1 text-xs text-red-700 dark:text-red-400">
          {msg}
        </p>
      ) : check?.ok && kind !== "cpf" ? (
        <p className="mt-1 text-xs text-stone-500">Validado pelo dígito verificador.</p>
      ) : null}
    </div>
  );
}

// ─────────── Botão e estados da consulta ───────────

/**
 * Consulta manual: nada é consultado ao digitar, colar, navegar ou abrir o
 * formulário — só no clique, com documento completo e válido.
 */
export function CnpjLookup({
  taxId,
  context = "customer",
  excludeCustomerId,
  perms,
  onResult,
  onReset,
  onUseExisting,
  onUpdateExisting,
}: {
  taxId: string;
  context?: "customer" | "settings";
  excludeCustomerId?: string | null;
  perms: CnpjPermissions;
  onResult: (r: LookupResult, target: ExistingCustomer | null) => void;
  onReset?: () => void;
  onUseExisting?: (c: ExistingCustomer) => void;
  /** Se ausente, a opção "Atualizar dados cadastrais" não aparece. */
  onUpdateExisting?: (c: ExistingCustomer) => void;
}) {
  const [status, setStatus] = useState<Status>({ s: "idle" });
  const [confirmPaid, setConfirmPaid] = useState<null | "fiscal" | "online">(null);
  const current = cleanTaxId(taxId);
  const latest = useRef(current);
  const seq = useRef(0);
  const target = useRef<ExistingCustomer | null>(null);
  const valid = checkTaxId(taxId, "cnpj").ok;

  // CNPJ mudou: respostas pendentes viram obsoletas e o resultado anterior é descartado.
  useEffect(() => {
    if (latest.current !== current) {
      latest.current = current;
      seq.current++;
      target.current = null;
      setStatus({ s: "idle" });
      setConfirmPaid(null);
      onReset?.();
    }
  }, [current, onReset]);

  if (!perms.lookup) return null;

  const loading = status.s === "loading";

  async function run(purpose: LookupResult["purpose"], skipInternal = false) {
    if (loading || !valid) return;
    const mySeq = ++seq.current;
    const asked = current;
    setStatus({ s: "loading", purpose });
    setConfirmPaid(null);
    const r = await cnpjLookupAction({ taxId: asked, purpose, context, excludeCustomerId: excludeCustomerId ?? null, skipInternal });
    if (mySeq !== seq.current || latest.current !== asked) return; // resposta obsoleta
    if (!r.ok) {
      setStatus({ s: "error", message: r.error, code: "action", retryAfterSec: null });
      return;
    }
    const o = r.data;
    if (o.kind === "existing") {
      setStatus({ s: "existing", customers: o.customers, canUpdate: o.canUpdate });
    } else if (o.kind === "error") {
      setStatus({ s: "error", message: o.message, code: o.code, retryAfterSec: o.retryAfterSec });
    } else {
      const result: LookupResult = { lookupId: o.lookupId, data: o.data, reused: o.reused, lookedUpAt: o.lookedUpAt, mode: o.mode, cost: o.cost, needsReview: o.needsReview, purpose };
      setStatus({ s: "done", result });
      onResult(result, target.current);
    }
  }

  const retryable = status.s === "error" && ["unavailable", "rate_limit", "too_many", "action"].includes(status.code);

  return (
    <div className="space-y-2" data-testid="cnpj-lookup">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={btnCls("secondary")}
          disabled={!valid || loading}
          aria-busy={loading}
          onClick={() => {
            target.current = null;
            void run("basic");
          }}
          title={valid ? "Consultar dados cadastrais deste CNPJ" : "Informe um CNPJ completo e válido"}
        >
          {loading && status.purpose === "basic" ? "Consultando…" : "Consultar CNPJ"}
        </button>
        {status.s === "done" && perms.paid ? (
          <>
            <button type="button" className={btnCls("ghost")} disabled={loading} onClick={() => setConfirmPaid("fiscal")}>
              Dados fiscais (IE/Simples)
            </button>
            <button type="button" className={btnCls("ghost")} disabled={loading} onClick={() => setConfirmPaid("online")}>
              Atualizar online
            </button>
          </>
        ) : null}
        {loading ? (
          <span role="status" className="text-xs text-stone-500">
            Consultando… seus dados digitados foram mantidos.
          </span>
        ) : null}
      </div>

      {confirmPaid ? (
        <Alert tone="yellow">
          <p>
            {confirmPaid === "fiscal"
              ? "A consulta de dados fiscais (Simples/MEI e inscrições estaduais) consome créditos adicionais da CNPJá."
              : "A atualização online busca os dados direto na Receita e debita créditos mesmo que já exista consulta recente."}
          </p>
          <div className="mt-2 flex gap-2">
            <button type="button" className={btnCls("primary")} onClick={() => void run(confirmPaid, true)}>
              Confirmar consulta com custo
            </button>
            <button type="button" className={btnCls("ghost")} onClick={() => setConfirmPaid(null)}>
              Cancelar
            </button>
          </div>
        </Alert>
      ) : null}

      {status.s === "existing" ? (
        <Alert tone="blue">
          <p className="font-medium">Este CNPJ já está cadastrado:</p>
          <ul className="mt-1 space-y-2">
            {status.customers.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {c.name}
                  {c.legalName && c.legalName !== c.name ? ` · ${c.legalName}` : ""} · {c.kind === "fixed" ? "Ponto fixo" : "Eventual"}
                </span>
                <span className="flex flex-wrap gap-2">
                  {onUseExisting ? (
                    <button type="button" className={btnCls("primary")} onClick={() => onUseExisting(c)}>
                      Usar cliente cadastrado
                    </button>
                  ) : null}
                  {onUpdateExisting && status.canUpdate && perms.updateExisting ? (
                    <button
                      type="button"
                      className={btnCls("secondary")}
                      onClick={() => {
                        target.current = c;
                        onUpdateExisting(c);
                        void run("basic", true);
                      }}
                    >
                      Atualizar dados cadastrais
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs">Usar o cadastro existente mantém preços negociados, condições e histórico. Nenhuma consulta externa foi feita.</p>
        </Alert>
      ) : null}

      {status.s === "error" ? (
        <Alert tone={status.code === "not_found" ? "yellow" : "red"}>
          <p>{status.message}</p>
          {retryable ? (
            <button type="button" className={cx(btnCls("secondary"), "mt-2")} onClick={() => void run("basic", !!target.current)}>
              Tentar novamente
            </button>
          ) : null}
        </Alert>
      ) : null}
    </div>
  );
}

// ─────────── Resumo + diferenças por campo ───────────

function fmtDate(iso: string | null | undefined) {
  if (!iso) return "Não informado";
  return formatDateBR(iso.slice(0, 10));
}

export function RegistrySummary({ r }: { r: LookupResult }) {
  const d = r.data;
  const active = isActiveStatus(d.status);
  const a = d.address;
  const addr = [a.street, a.number, a.complement, a.district, a.city && a.state ? `${a.city}/${a.state}` : a.city ?? a.state, a.zip && a.zip.length === 8 ? `${a.zip.slice(0, 5)}-${a.zip.slice(5)}` : a.zip].filter(Boolean).join(", ");
  return (
    <div className="space-y-1 rounded-xl border border-stone-200 p-3 text-sm dark:border-white/[0.08]" data-testid="registry-summary">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{d.name ?? "Razão social não informada"}</span>
        <Badge tone="gray">{d.head === true ? "Matriz" : d.head === false ? "Filial" : "Matriz/filial não informado"}</Badge>
        <Badge tone={active === false ? "red" : active ? "green" : "gray"}>{d.status.text ?? "Situação não informada"}</Badge>
        {r.mode === "mock" ? <Badge tone="blue">Simulado</Badge> : null}
      </div>
      <p className="text-xs text-stone-500">
        CNPJ {formatCnpj(d.taxId)} · Encontrado na CNPJá · Dados de {fmtDate(d.updated)} · Consultado em {fmtDate(r.lookedUpAt)}
        {r.reused ? " (consulta recente reaproveitada, sem novo débito)" : ""}
      </p>
      {d.alias ? <p>Fantasia: {d.alias}</p> : null}
      <p>Endereço cadastral: {addr || "Não informado"}</p>
      {d.mainActivity ? (
        <p className="text-xs text-stone-500">
          CNAE {d.mainActivity.id} — {d.mainActivity.text ?? "Não informado"}
        </p>
      ) : null}
      {r.purpose === "fiscal" && d.fiscal ? (
        <p className="text-xs text-stone-500">
          Simples: {d.fiscal.simples ? (d.fiscal.simples.optant ? `optante desde ${fmtDate(d.fiscal.simples.since)}` : "não optante") : "Não informado"} · MEI:{" "}
          {d.fiscal.simei ? (d.fiscal.simei.optant ? "sim" : "não") : "Não informado"}
        </p>
      ) : (
        <p className="text-xs text-stone-500">Dados fiscais: Não consultado</p>
      )}
      {d.stale ? <Alert tone="yellow">Dados em cache além do prazo configurado (de {fmtDate(d.updated)}). Confira antes de salvar.</Alert> : null}
      {active === false ? (
        <Alert tone="yellow">Situação cadastral diferente de ativa ({d.status.text}). O cadastro ficará sinalizado para revisão; nenhuma operação é bloqueada.</Alert>
      ) : null}
      {!d.name || !a.street ? <Alert tone="yellow">Consulta com dados parciais: confira e complete manualmente.</Alert> : null}
    </div>
  );
}

/**
 * Diferenças por campo. Só aparecem campos com valor sugerido (vazio/nulo nunca
 * sobrescreve). Nada é salvo aqui: aplicar só altera o formulário.
 */
export function RegistryDiffPanel({
  current,
  data,
  fields,
  defaultUnchecked = ["phone", "email"],
  onApply,
  labels,
}: {
  current: Partial<Record<RegistryField, string>>;
  data: RegistryData;
  fields: RegistryField[];
  defaultUnchecked?: RegistryField[];
  onApply: (values: Partial<Record<RegistryField, string>>) => void;
  labels?: Partial<Record<RegistryField, string>>;
}) {
  const diffs: FieldDiff[] = registryDiff(current, data).filter((d) => fields.includes(d.field));
  const [sel, setSel] = useState<Record<string, boolean>>(() => Object.fromEntries(diffs.map((d) => [d.field, !defaultUnchecked.includes(d.field)])));
  const [applied, setApplied] = useState(false);
  if (!diffs.length) return <p className="text-xs text-stone-500">Os campos do formulário já conferem com a consulta.</p>;
  return (
    <div className="rounded-xl border border-stone-200 p-3 dark:border-white/[0.08]" data-testid="registry-diff">
      <p className="mb-2 text-sm font-medium">Diferenças encontradas — escolha o que aplicar ao formulário</p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-stone-500">
            <th className="w-8 py-1"></th>
            <th className="py-1">Campo</th>
            <th className="py-1">Atual</th>
            <th className="py-1">CNPJá</th>
          </tr>
        </thead>
        <tbody>
          {diffs.map((d) => (
            <tr key={d.field} className="border-t border-stone-100 dark:border-white/[0.06]">
              <td className="py-1">
                <input
                  type="checkbox"
                  className="accent-brand-700"
                  aria-label={`Aplicar ${REGISTRY_FIELD_LABEL[d.field]}`}
                  checked={!!sel[d.field]}
                  onChange={(e) => setSel({ ...sel, [d.field]: e.target.checked })}
                />
              </td>
              <td className="py-1">{labels?.[d.field] ?? REGISTRY_FIELD_LABEL[d.field]}</td>
              <td className="py-1 text-stone-500">{d.current || "—"}</td>
              <td className="py-1">{d.suggested}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          className={btnCls("secondary")}
          onClick={() => {
            const out: Partial<Record<RegistryField, string>> = {};
            for (const d of diffs) if (sel[d.field] && d.suggested) out[d.field] = d.suggested;
            onApply(out);
            setApplied(true);
          }}
        >
          Aplicar selecionados
        </button>
        {applied ? <span className="text-xs text-stone-500">Aplicado ao formulário. Salve para confirmar.</span> : null}
      </div>
    </div>
  );
}

/** Seleção de inscrição estadual quando a consulta fiscal retorna várias. */
export function StateRegistrationPicker({ data, value, onChange }: { data: RegistryData; value: string; onChange: (v: string) => void }) {
  const regs = data.fiscal?.registrations ?? [];
  if (!regs.length) return null;
  return (
    <div>
      <label className="mb-1 block text-sm font-medium" htmlFor="stateRegistration">
        Inscrição estadual
      </label>
      <select id="stateRegistration" className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— não usar —</option>
        {regs.map((r) => (
          <option key={`${r.state}-${r.number}`} value={r.number}>
            {r.number} · {r.state}
            {r.type ? ` · ${r.type}` : ""}
            {r.enabled ? "" : " (inativa)"}
          </option>
        ))}
      </select>
    </div>
  );
}
