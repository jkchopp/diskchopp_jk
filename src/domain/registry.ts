/**
 * Dados cadastrais de CNPJ já mapeados (independentes do provedor).
 * `null` = "Não informado" pela fonte; ausência de `fiscal` = "Não consultado".
 * O regime tributário nunca é inferido: só aparece se a fonte informar.
 */

export interface RegistryAddress {
  street: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  /** Código IBGE do município. */
  municipality: string | null;
}

export interface RegistryFiscal {
  simples: { optant: boolean; since: string | null } | null;
  simei: { optant: boolean; since: string | null } | null;
  registrations: { number: string; state: string; enabled: boolean; status: string | null; type: string | null }[];
}

export interface RegistryData {
  taxId: string;
  name: string | null;
  alias: string | null;
  /** true = matriz, false = filial, null = não informado. */
  head: boolean | null;
  status: { id: number | null; text: string | null };
  statusDate: string | null;
  address: RegistryAddress;
  mainActivity: { id: string; text: string | null } | null;
  phones: string[];
  emails: string[];
  /** Data dos dados na fonte (não confundir com a data da consulta). */
  updated: string | null;
  /** Dados servidos do cache da fonte além do prazo pedido. */
  stale: boolean;
  fiscal?: RegistryFiscal;
}

export type RegistryVerification = "check_digit" | "found" | "not_found";

/** Metadados guardados no cadastro após confirmar o formulário. */
export interface RegistryInfo {
  source: "cnpja" | "manual";
  verification: RegistryVerification;
  mode?: string;
  lookupId?: string | null;
  lookedUpAt?: string | null;
  dataUpdatedAt?: string | null;
  stale?: boolean;
  head?: boolean | null;
  status?: { id: number | null; text: string | null };
  statusDate?: string | null;
  mainActivity?: { id: string; text: string | null } | null;
  municipality?: string | null;
  fiscal?: RegistryFiscal;
  stateRegistration?: string | null;
  /** Situação diferente de ativa: revisar (não bloqueia operações). */
  needsReview?: boolean;
}

export interface CustomerSnapshot {
  name: string;
  legalName: string;
  document: string;
  phone: string;
  email: string;
  address: Record<string, unknown>;
  capturedAt: string;
  backfilled?: boolean;
}

/** Situação "ativa" na Receita (id 2 na CNPJá). */
export function isActiveStatus(s: { id: number | null; text: string | null } | null | undefined): boolean | null {
  if (!s || (s.id === null && !s.text)) return null;
  if (s.id !== null) return s.id === 2;
  return (s.text ?? "").trim().toLowerCase() === "ativa";
}

export const VERIFICATION_LABEL: Record<RegistryVerification, string> = {
  check_digit: "Validado pelo dígito verificador",
  found: "Encontrado na CNPJá",
  not_found: "Não localizado na consulta",
};

export const CUSTOMER_FIELDS = ["legalName", "name", "street", "number", "complement", "district", "city", "state", "zip", "phone", "email"] as const;
export type RegistryField = (typeof CUSTOMER_FIELDS)[number];

export const REGISTRY_FIELD_LABEL: Record<RegistryField, string> = {
  legalName: "Razão social",
  name: "Nome fantasia",
  street: "Logradouro",
  number: "Número",
  complement: "Complemento",
  district: "Bairro",
  city: "Cidade",
  state: "UF",
  zip: "CEP",
  phone: "Telefone",
  email: "E-mail",
};

/** Valores sugeridos pela consulta, por campo. Nunca vazio/nulo: campos sem valor ficam fora. */
export function registrySuggestions(d: RegistryData): Partial<Record<RegistryField, string>> {
  const out: Partial<Record<RegistryField, string>> = {};
  const put = (k: RegistryField, v: string | null | undefined) => {
    const t = (v ?? "").trim();
    if (t) out[k] = t;
  };
  put("legalName", d.name);
  put("name", d.alias);
  put("street", d.address.street);
  put("number", d.address.number);
  put("complement", d.address.complement);
  put("district", d.address.district);
  put("city", d.address.city);
  put("state", d.address.state);
  const z = (d.address.zip ?? "").replace(/\D/g, "");
  put("zip", z.length === 8 ? `${z.slice(0, 5)}-${z.slice(5)}` : d.address.zip);
  put("phone", d.phones[0]);
  put("email", d.emails[0]);
  return out;
}

export interface FieldDiff {
  field: RegistryField;
  current: string;
  suggested: string;
}

/** Diferenças entre o cadastro atual e a consulta (só campos com valor sugerido e diferente). */
export function registryDiff(current: Partial<Record<RegistryField, string | null | undefined>>, d: RegistryData): FieldDiff[] {
  const sug = registrySuggestions(d);
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();
  const diffs: FieldDiff[] = [];
  for (const f of CUSTOMER_FIELDS) {
    const s = sug[f];
    if (!s) continue;
    const c = (current[f] ?? "").toString();
    const same = f === "zip" || f === "phone" ? c.replace(/\D/g, "") === s.replace(/\D/g, "") : norm(c) === norm(s);
    if (!same) diffs.push({ field: f, current: c, suggested: s });
  }
  return diffs;
}

/** Aplica só os campos escolhidos e só valores não vazios. */
export function applyRegistryFields<T extends Partial<Record<RegistryField, string>>>(current: T, d: RegistryData, fields: RegistryField[]): T {
  const sug = registrySuggestions(d);
  const out = { ...current };
  for (const f of fields) {
    const v = sug[f];
    if (v) (out as Record<string, string>)[f] = v;
  }
  return out;
}

/** Preenche apenas campos vazios (cadastro novo). */
export function fillEmptyFields<T extends Partial<Record<RegistryField, string>>>(current: T, d: RegistryData): T {
  const sug = registrySuggestions(d);
  const out = { ...current };
  for (const [f, v] of Object.entries(sug)) {
    if (!((out as Record<string, string | undefined>)[f] ?? "").trim()) (out as Record<string, string>)[f] = v as string;
  }
  return out;
}
