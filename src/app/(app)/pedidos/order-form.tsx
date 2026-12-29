"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { BOLETO_FEE_LABEL, boletoDueDate, PAYMENT_METHOD_LABEL, simulateCredit, simulateDebit, syncBoletoFeeAddition, type CreditPolicy, type PaymentMethod } from "@/domain/payments";
import { SearchSelect } from "@/components/search-select";
import { computeOrderTotals, DISCOUNT_BASE_LABEL, TotalsError, type DiscountBase, type OrderTotals } from "@/domain/order-totals";
import { priceFromBasis, PRICE_ORIGIN_LABEL, type CustomerKind, type Modality, type PriceBasis } from "@/domain/pricing";
import { bpsToPercentLabel, centsToInput, e4ToInput, formatBRL, formatPerLiter, parseCents, parseE4, perLiterE4FromBarrel } from "@/domain/money";
import { addDays, todayISO } from "@/domain/dates";
import { MODALITY_LABEL } from "@/domain/labels";
import { Alert, Badge, btnCls, cx, inputCls, Money } from "@/components/ui";
import { CopyButton } from "@/components/forms";
import { CnpjLookup, RegistryDiffPanel, RegistrySummary, StateRegistrationPicker, TaxIdInput, type CnpjPermissions, type ExistingCustomer, type LookupResult } from "@/components/cnpj-lookup";
import { fillEmptyFields } from "@/domain/registry";
import { checkTaxId, cleanTaxId, formatTaxId } from "@/domain/tax-id";
import { updateCustomerRegistryAction } from "@/app/_lib/cnpj-actions";
import { useCepLookup } from "@/components/cep-field";
import {
  availabilityAction,
  customerSearchAction,
  duplicateCheckAction,
  equipmentCheckAction,
  quickCustomerAction,
  quoteAction,
  saveOrderAction,
} from "./actions";

// ─────────── Tipos ───────────

interface Address {
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  city?: string;
  state?: string;
  zip?: string;
  lat?: number | null;
  lng?: number | null;
}
interface Variant {
  id: string;
  productId: string;
  brand: string;
  name: string;
  beerType: string;
  liters: number;
  costPerLiterE4: number | null;
  priceFixedE4: number | null;
  priceEventE4: number | null;
}
export interface FormOptions {
  variants: Variant[];
  services: { id: string; name: string; category: string; priceCents: number; checklist?: unknown }[];
  equipment: { id: string; code: string; name: string; category: string; status: string; taps: number | null }[];
  people: { id: string; name: string }[];
  creditPolicy: CreditPolicy;
  minMarginBps: number;
  pixKey: string;
  boletoDefaultDays: number;
  canViewCosts: boolean;
  canManualPrice: boolean;
  canBelowMargin: boolean;
  cnpjPerms: CnpjPermissions;
}
interface Item {
  id?: string | null;
  variantId: string;
  modality: Modality;
  quantity: number;
  manual: { basis: PriceBasis; value: number } | null;
  manualReason?: string | null;
  belowMarginReason?: string | null;
}
interface Svc {
  id?: string | null;
  serviceId: string;
  description?: string | null;
  quantity: number;
  unitCents: number;
  charged: boolean;
  responsibleId?: string | null;
  scheduledDate?: string | null;
  equipmentId?: string | null;
}
interface Eqp {
  id?: string | null;
  equipmentId: string;
  mode: "temporary" | "fixed";
  location?: string;
  responsibleId?: string | null;
}
interface Plan {
  method: PaymentMethod;
  amountCents: number;
  installments?: number;
  boleto?: { issueDate: string; days: number; idCode?: string; code?: string; feeCents?: number; dueDateOverride?: string | null; overrideReason?: string | null } | null;
}
export interface OrderState {
  id?: string | null;
  expectedVersion?: number | null;
  customerId: string;
  orderDate: string;
  eventDate?: string | null;
  eventStart?: string | null;
  eventEnd?: string | null;
  eventLocation?: string;
  deliveryAddress?: Address;
  deliveryDate?: string | null;
  deliveryWindowStart?: string | null;
  deliveryWindowEnd?: string | null;
  pickupDate?: string | null;
  pickupTime?: string | null;
  onsiteContactName?: string;
  onsiteContactPhone?: string;
  driverId?: string | null;
  deliveryNotes?: string;
  internalNotes?: string;
  deliveryFeeCents?: number;
  additions?: { label: string; amountCents: number; serviceId?: string | null }[];
  discount?: { type: "amount" | "percent"; value: number; base: DiscountBase } | null;
  items?: Item[];
  services?: Svc[];
  equipment?: Eqp[];
  paymentPlan?: Plan[];
}
interface Customer {
  id: string;
  name: string;
  kind: string;
  phone: string;
  document: string;
  address: unknown;
}
type Quote = { variantId: string; modality: Modality; origin: string; perLiterE4?: number; barrelCents?: number };

const TABS = [
  { key: "dados", label: "1. Dados principais" },
  { key: "produtos", label: "2. Produtos" },
  { key: "servicos", label: "3. Serviços técnicos" },
  { key: "equipamentos", label: "4. Equipamentos" },
  { key: "pagamento", label: "5. Pagamento" },
] as const;

function Lbl({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-xs font-medium text-stone-600 dark:text-stone-400">
      {children}
    </label>
  );
}

/** Campo monetário que aceita "1.234,56" e só confirma ao sair do campo. */
function MoneyInput({ cents, onChange, id, disabled, scale = 2, ariaLabel, live = false }: { cents: number | null | undefined; onChange: (v: number | null) => void; id?: string; disabled?: boolean; scale?: 2 | 4; ariaLabel?: string; live?: boolean }) {
  const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "" : scale === 2 ? centsToInput(v) : e4ToInput(v));
  const [text, setText] = useState(fmt(cents));
  const [focused, setFocused] = useState(false);
  return (
    <input
      id={id}
      aria-label={ariaLabel}
      inputMode="decimal"
      disabled={disabled}
      className={cx(inputCls, "text-right tabular")}
      value={focused ? text : fmt(cents)}
      onFocus={() => {
        setText(fmt(cents));
        setFocused(true);
      }}
      onChange={(e) => {
        setText(e.target.value);
        // Calcula na hora: os outros campos (litro/barril/total) acompanham enquanto digita.
        if (live && e.target.value.trim() !== "") {
          const v = scale === 2 ? parseCents(e.target.value) : parseE4(e.target.value);
          if (v !== null && v >= 0) onChange(v);
        }
      }}
      onBlur={() => {
        setFocused(false);
        const v = scale === 2 ? parseCents(text) : parseE4(text);
        onChange(text.trim() === "" ? null : v);
      }}
    />
  );
}

export function OrderForm({ initial, options, initialCustomer, locked }: { initial: OrderState; options: FormOptions; initialCustomer: Customer | null; locked: "none" | "items" }) {
  const router = useRouter();
  const [o, setO] = useState<OrderState>(initial);
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("dados");
  const tabIndex = TABS.findIndex((t) => t.key === tab);
  const stepsRef = useRef<HTMLDivElement>(null);
  const goTo = (key: (typeof TABS)[number]["key"]) => {
    setTab(key);
    stepsRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const [customer, setCustomer] = useState<Customer | null>(initialCustomer);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [avail, setAvail] = useState<{ variantId: string; available: number; requested: number; after: number; shortage: number }[]>([]);
  const [error, setError] = useState<{ message: string; fields?: Record<string, string> } | null>(null);
  const [saving, startSave] = useTransition();
  const kind: CustomerKind = customer?.kind === "fixed" ? "fixed" : "event";
  const items = useMemo(() => o.items ?? [], [o.items]);
  const services = o.services ?? [];
  const eqs = o.equipment ?? [];
  const plan = o.paymentPlan ?? [];
  const itemsLocked = locked === "items";

  const set = <K extends keyof OrderState>(k: K, v: OrderState[K]) => setO((p) => ({ ...p, [k]: v }));
  const setItem = (i: number, patch: Partial<Item>) => set("items", items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const setSvc = (i: number, patch: Partial<Svc>) => set("services", services.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const setEq = (i: number, patch: Partial<Eqp>) => set("equipment", eqs.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const setPlan = (i: number, patch: Partial<Plan>) => set("paymentPlan", plan.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  /** Taxa do boleto: soma no valor da linha do boleto e vira o acréscimo "Taxa do boleto" do pedido. */
  const setBoletoFee = (i: number, feeCents: number) =>
    setO((prev) => {
      const pl = (prev.paymentPlan ?? []).map((s, j) => {
        if (j !== i || !s.boleto) return s;
        const delta = feeCents - (s.boleto.feeCents ?? 0);
        return { ...s, amountCents: Math.max(0, (s.amountCents || 0) + delta), boleto: { ...s.boleto, feeCents } };
      });
      return { ...prev, paymentPlan: pl };
    });

  // Taxa do boleto: o acréscimo "Taxa do boleto" é derivado das formas de pagamento (o servidor grava igual).
  const additionsWithFee = syncBoletoFeeAddition(o.additions ?? [], plan, (amountCents) => ({ label: BOLETO_FEE_LABEL, amountCents }));
  const boletoFeeTotal = plan.reduce((t, p) => t + (p.method === "boleto" ? (p.boleto?.feeCents ?? 0) : 0), 0);

  // Cotação automática (prioridade de preços no servidor) sempre que cliente/itens mudam.
  const quoteKey = JSON.stringify([o.customerId, kind, items.map((i) => [i.variantId, i.modality])]);
  useEffect(() => {
    const reqs = items.filter((i) => i.variantId).map((i) => ({ variantId: i.variantId, modality: i.modality }));
    if (!o.customerId || !reqs.length) return;
    let alive = true;
    quoteAction(o.customerId, kind, reqs).then((r) => {
      if (alive && r.ok) setQuotes(r.data as Quote[]);
    });
    availabilityAction(items.filter((i) => i.variantId).map((i) => ({ variantId: i.variantId, quantity: i.quantity }))).then((r) => {
      if (alive && r.ok) setAvail(r.data);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey, items.map((i) => i.quantity).join(",")]);

  const variantOf = (id: string) => options.variants.find((v) => v.id === id);
  const priceOf = (it: Item) => {
    const v = variantOf(it.variantId);
    if (!v) return null;
    if (it.modality === "bonus") return { origin: "bonus", perLiterE4: 0, barrelCents: 0 };
    if (it.manual) return { origin: "manual", ...priceFromBasis(it.manual.basis, it.manual.value, v.liters) };
    const q = quotes.find((x) => x.variantId === it.variantId && x.modality === it.modality) ?? quotes.find((x) => x.variantId === it.variantId);
    if (!q || q.origin === "missing" || q.barrelCents === undefined) return { origin: "missing", perLiterE4: 0, barrelCents: 0 };
    return { origin: q.origin, perLiterE4: q.perLiterE4 ?? 0, barrelCents: q.barrelCents };
  };

  let totals: OrderTotals | null = null;
  let totalsError: string | null = null;
  try {
    totals = computeOrderTotals({
      items: items
        .filter((i) => variantOf(i.variantId))
        .map((it, idx) => {
          const v = variantOf(it.variantId)!;
          return { key: String(idx), modality: it.modality, quantity: Math.max(1, it.quantity || 1), liters: v.liters, barrelCents: priceOf(it)?.barrelCents ?? 0, costPerLiterE4: v.costPerLiterE4 ?? 0 };
        }),
      services: services.map((s, i) => ({ key: String(i), serviceId: s.serviceId, charged: s.charged, quantity: s.quantity, unitCents: s.unitCents })),
      deliveryFeeCents: o.deliveryFeeCents ?? 0,
      additions: additionsWithFee,
      discount: o.discount ?? null,
    });
  } catch (e) {
    totalsError = e instanceof TotalsError ? e.message : "Erro no cálculo";
  }

  const planSum = plan.reduce((a, p) => a + (p.amountCents || 0), 0);
  const fe = error?.fields ?? {};

  function save() {
    setError(null);
    const payload = {
      ...o,
      deliveryFeeCents: o.deliveryFeeCents ?? 0,
      items: items.filter((i) => i.variantId),
      services: services.filter((s) => s.serviceId),
      equipment: eqs.filter((e) => e.equipmentId),
    };
    startSave(async () => {
      const r = await saveOrderAction(payload);
      if (r.ok) {
        router.push(`/pedidos/${(r.data as { id: string }).id}`);
        router.refresh();
      } else {
        setError({ message: r.error, fields: r.fieldErrors });
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  }

  return (
    <div className="space-y-4">
      {error ? (
        <Alert tone="red">
          <p className="font-medium">{error.message}</p>
          {error.fields && Object.keys(error.fields).length ? (
            <ul className="mt-1 list-disc pl-5 text-xs">
              {Object.entries(error.fields).map(([k, v]) => (
                <li key={k}>
                  {k}: {v}
                </li>
              ))}
            </ul>
          ) : null}
        </Alert>
      ) : null}
      {itemsLocked ? <Alert tone="blue">Pedido já expedido: produtos, preços e equipamentos ficam travados. Registre consumo/devolução ou cancele com devolução.</Alert> : null}

      {/* Celular: indicador compacto de etapa; telas maiores: abas. O estado do pedido fica no formulário (trocar de etapa ou girar a tela não perde nada). */}
      <div ref={stepsRef} className="scroll-mt-20 sm:hidden">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold" aria-live="polite">
            Etapa {tabIndex + 1} de {TABS.length} · {TABS[tabIndex].label.replace(/^\d+\.\s*/, "")}
          </p>
          {totals ? (
            <p className="text-right text-xs text-stone-500 dark:text-stone-400">
              Total <Money cents={totals.dueTotalCents} className="block text-sm font-semibold text-stone-900 dark:text-stone-100" />
            </p>
          ) : null}
        </div>
        <div className="mt-2 grid grid-cols-5 gap-1.5" role="tablist" aria-label="Etapas do pedido">
          {TABS.map((t, i) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              aria-label={t.label}
              onClick={() => goTo(t.key)}
              className="flex min-h-11 items-center"
            >
              <span className={cx("h-1.5 w-full rounded-full", i <= tabIndex ? "bg-brand-600" : "bg-stone-300 dark:bg-white/15")} />
            </button>
          ))}
        </div>
      </div>
      <div role="tablist" aria-label="Seções do pedido" className="hidden gap-1 overflow-x-auto border-b border-stone-200 sm:flex dark:border-stone-800">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cx("min-h-11 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap", tab === t.key ? "border-brand-600 text-brand-800 dark:text-brand-200" : "border-transparent text-stone-600 dark:text-stone-400")}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-4" role="tabpanel">
          {tab === "dados" ? (
            <MainTab o={o} set={set} customer={customer} setCustomer={setCustomer} people={options.people} fe={fe} lockCustomer={Boolean(o.id) && locked !== "none"} cnpjPerms={options.cnpjPerms} />
          ) : null}

          {tab === "produtos" ? (
            <section className="space-y-3">
              {!o.customerId ? <Alert>Selecione o cliente na aba 1 para aplicar os preços negociados.</Alert> : null}
              {items.map((it, i) => {
                const v = variantOf(it.variantId);
                const pr = priceOf(it);
                const t = totals?.items.find((x) => x.key === String(i));
                const av = avail.find((a) => a.variantId === it.variantId);
                const below = t && it.modality === "sale" && t.margin.marginBps !== null && t.margin.marginBps < options.minMarginBps;
                return (
                  <div key={i} data-item-row className="rounded-2xl border border-stone-200 bg-white p-3 dark:border-white/[0.06] dark:bg-stone-900">
                    <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2 sm:grid-cols-6">
                      <div className="min-[400px]:col-span-2 sm:col-span-3">
                        <Lbl>Produto e litragem</Lbl>
                        <SearchSelect
                          ariaLabel={`Produto e litragem — item ${i + 1}`}
                          disabled={itemsLocked}
                          value={it.variantId}
                          placeholder="Selecione…"
                          searchPlaceholder="Pesquisar produto, marca ou litragem"
                          onChange={(v) => setItem(i, { variantId: v, manual: null })}
                          options={options.variants.map((vv) => ({ value: vv.id, label: `${vv.name} · ${vv.liters} L`, hint: vv.brand && vv.brand !== vv.name ? vv.brand : undefined }))}
                        />
                      </div>
                      <div>
                        <Lbl>Modalidade</Lbl>
                        <select aria-label={`Modalidade — item ${i + 1}`} disabled={itemsLocked} className={inputCls} value={it.modality} onChange={(e) => setItem(i, { modality: e.target.value as Modality })}>
                          {Object.entries(MODALITY_LABEL).map(([k, l]) => (
                            <option key={k} value={k}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <Lbl>Barris</Lbl>
                        <div className="flex items-stretch gap-1.5">
                          <button
                            type="button"
                            aria-label={`Menos um barril — item ${i + 1}`}
                            disabled={itemsLocked || it.quantity <= 1}
                            className={btnCls("secondary", "w-11 shrink-0 px-0 text-lg")}
                            onClick={() => setItem(i, { quantity: Math.max(1, it.quantity - 1) })}
                          >
                            −
                          </button>
                          <input
                            aria-label={`Barris — item ${i + 1}`}
                            disabled={itemsLocked}
                            inputMode="numeric"
                            className={cx(inputCls, "min-w-0 text-center tabular")}
                            value={it.quantity || ""}
                            onChange={(e) => {
                              const n = Math.trunc(Number(e.target.value.replace(/\D/g, "")));
                              setItem(i, { quantity: Number.isFinite(n) ? Math.min(n, 999) : 0 });
                            }}
                            onBlur={() => {
                              if (!it.quantity || it.quantity < 1) setItem(i, { quantity: 1 });
                            }}
                          />
                          <button
                            type="button"
                            aria-label={`Mais um barril — item ${i + 1}`}
                            disabled={itemsLocked || it.quantity >= 999}
                            className={btnCls("secondary", "w-11 shrink-0 px-0 text-lg")}
                            onClick={() => setItem(i, { quantity: Math.min(999, (it.quantity || 0) + 1) })}
                          >
                            +
                          </button>
                        </div>
                      </div>
                      <div className="flex items-end">
                        {!itemsLocked ? (
                          <button type="button" className={btnCls("ghost", "w-full text-red-700")} onClick={() => set("items", items.filter((_, j) => j !== i))}>
                            Remover
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {v && it.modality !== "bonus" ? (
                      <div className="mt-2 grid grid-cols-1 min-[400px]:grid-cols-3 gap-2">
                        <div>
                          <Lbl>R$ por litro</Lbl>
                          <MoneyInput
                            live
                            scale={4}
                            ariaLabel="Preço por litro"
                            disabled={itemsLocked || !options.canManualPrice}
                            cents={pr?.perLiterE4 ?? null}
                            onChange={(val) => setItem(i, { manual: val === null ? null : { basis: "liter", value: val } })}
                          />
                        </div>
                        <div>
                          <Lbl>R$ por barril ({v.liters} L)</Lbl>
                          <MoneyInput
                            live
                            ariaLabel="Preço por barril"
                            disabled={itemsLocked || !options.canManualPrice}
                            cents={pr?.barrelCents ?? null}
                            onChange={(val) => setItem(i, { manual: val === null ? null : { basis: "barrel", value: val } })}
                          />
                        </div>
                        <div>
                          <Lbl>
                            {it.modality === "consignment" ? "Potencial" : "Total"} ({it.quantity || 1} {(it.quantity || 1) === 1 ? "barril" : "barris"})
                          </Lbl>
                          <MoneyInput
                            live
                            ariaLabel="Total do item"
                            disabled={itemsLocked || !options.canManualPrice}
                            cents={(pr?.barrelCents ?? 0) * Math.max(1, it.quantity || 1)}
                            onChange={(val) => {
                              if (val === null) return setItem(i, { manual: null });
                              const qtd = Math.max(1, it.quantity || 1);
                              // Total ÷ barris: exato vira preço por barril; senão guarda por litro (4 casas) para não perder centavos.
                              setItem(i, { manual: val % qtd === 0 ? { basis: "barrel", value: val / qtd } : { basis: "liter", value: perLiterE4FromBarrel(val, v.liters * qtd) } });
                            }}
                          />
                        </div>
                        <div className="min-[400px]:col-span-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={pr?.origin === "missing" ? "red" : pr?.origin === "manual" ? "yellow" : "blue"}>Origem: {PRICE_ORIGIN_LABEL[(pr?.origin ?? "missing") as keyof typeof PRICE_ORIGIN_LABEL]}</Badge>
                            {it.manual && !itemsLocked ? (
                              <button type="button" className="text-brand-800 underline dark:text-brand-200" onClick={() => setItem(i, { manual: null, manualReason: null })}>
                                Voltar ao preço automático
                              </button>
                            ) : null}
                          </div>
                          <div className="text-right">
                            <span className="text-stone-500">
                              {formatPerLiter(pr?.perLiterE4)} × {v.liters} L × {it.quantity || 1} ={" "}
                            </span>
                            <span className="text-sm font-semibold">{formatBRL(t?.lineCents ?? 0)}</span>
                            {it.modality === "consignment" ? <span className="text-stone-500"> (cobra só o consumido)</span> : null}
                          </div>
                        </div>
                      </div>
                    ) : v ? (
                      <p className="mt-2 text-xs text-stone-600">Bonificação: valor zero ao cliente; o custo é registrado na entrega, sem exigência de margem.</p>
                    ) : null}
                    {it.manual ? (
                      <div className="mt-2">
                        <Lbl>Motivo do preço manual (obrigatório)</Lbl>
                        <input disabled={itemsLocked} className={inputCls} value={it.manualReason ?? ""} onChange={(e) => setItem(i, { manualReason: e.target.value })} aria-invalid={Boolean(fe[`items.${i}.manualReason`])} />
                      </div>
                    ) : null}
                    {options.canViewCosts && t && it.modality === "sale" ? (
                      <p className={cx("mt-2 text-xs", below ? "text-red-700 dark:text-red-400" : "text-stone-500")}>
                        Custo {formatBRL(t.costCents)} · lucro {formatBRL(t.margin.profitCents)} · margem {bpsToPercentLabel(t.margin.marginBps)} · markup {bpsToPercentLabel(t.margin.markupBps)}
                        {below ? ` — abaixo da mínima (${bpsToPercentLabel(options.minMarginBps)})` : ""}
                      </p>
                    ) : null}
                    {below ? (
                      <div className="mt-2">
                        <Lbl>Justificativa para margem abaixo da mínima {options.canBelowMargin ? "" : "(exige perfil autorizado)"}</Lbl>
                        <input disabled={itemsLocked || !options.canBelowMargin} className={inputCls} value={it.belowMarginReason ?? ""} onChange={(e) => setItem(i, { belowMarginReason: e.target.value })} />
                      </div>
                    ) : null}
                    {av && av.after < 0 && it.modality !== "bonus" ? <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">Estoque disponível {av.available}: a venda é permitida, mas ficará pendência de estoque negativo para regularizar.</p> : null}
                    {fe[`items.${i}`] ? <p className="mt-1 text-xs text-red-700">{fe[`items.${i}`]}</p> : null}
                  </div>
                );
              })}
              {!itemsLocked ? (
                <button type="button" className={btnCls("secondary")} onClick={() => set("items", [...items, { variantId: "", modality: kind === "fixed" ? "sale" : "sale", quantity: 1, manual: null }])}>
                  + Adicionar produto
                </button>
              ) : null}

              <div className="grid gap-3 rounded-2xl border border-stone-200 bg-white p-3 sm:grid-cols-2 dark:border-white/[0.06] dark:bg-stone-900">
                <div>
                  <Lbl htmlFor="fee">Taxa de entrega (R$)</Lbl>
                  <MoneyInput id="fee" disabled={itemsLocked} cents={o.deliveryFeeCents ?? 0} onChange={(v) => set("deliveryFeeCents", v ?? 0)} />
                  <p className="mt-1 text-xs text-stone-500">Não use junto com o serviço técnico “Entrega agendada” cobrado: o sistema bloqueia cobrança em dobro.</p>
                </div>
                <div>
                  <Lbl>Desconto</Lbl>
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      disabled={itemsLocked}
                      className={inputCls}
                      value={o.discount?.type ?? ""}
                      onChange={(e) => set("discount", e.target.value ? { type: e.target.value as "amount" | "percent", value: o.discount?.value ?? 0, base: o.discount?.base ?? "products" } : null)}
                      aria-label="Tipo de desconto"
                    >
                      <option value="">Sem desconto</option>
                      <option value="amount">R$</option>
                      <option value="percent">%</option>
                    </select>
                    {o.discount ? (
                      <>
                        <MoneyInput
                          ariaLabel="Valor do desconto"
                          disabled={itemsLocked}
                          cents={o.discount.type === "percent" ? o.discount.value : o.discount.value}
                          onChange={(v) => set("discount", { ...o.discount!, value: Math.max(0, v ?? 0) })}
                        />
                        <select disabled={itemsLocked} className={inputCls} value={o.discount.base} onChange={(e) => set("discount", { ...o.discount!, base: e.target.value as DiscountBase })} aria-label="Base do desconto">
                          {Object.entries(DISCOUNT_BASE_LABEL).map(([k, l]) => (
                            <option key={k} value={k}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </>
                    ) : null}
                  </div>
                  {o.discount?.type === "percent" ? <p className="mt-1 text-xs text-stone-500">Percentual com 2 casas (ex.: 5,00 = 5%).</p> : null}
                  {totals && o.discount ? (
                    <p className="mt-1 text-xs text-stone-600">
                      Base {formatBRL(totals.discountBaseCents)} → desconto {formatBRL(totals.discountCents)}
                    </p>
                  ) : null}
                </div>
                <div className="sm:col-span-2">
                  <Lbl>Acréscimos</Lbl>
                  {(o.additions ?? []).map((a, i) =>
                    a.label.trim() === BOLETO_FEE_LABEL ? null : (
                    <div key={i} className="mb-2 grid grid-cols-[1fr_8rem_auto] gap-2">
                      <input disabled={itemsLocked} className={inputCls} placeholder="Descrição do acréscimo" aria-label="Descrição do acréscimo" value={a.label} onChange={(e) => set("additions", (o.additions ?? []).map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                      <MoneyInput disabled={itemsLocked} cents={a.amountCents} onChange={(v) => set("additions", (o.additions ?? []).map((x, j) => (j === i ? { ...x, amountCents: v ?? 0 } : x)))} />
                      <button type="button" disabled={itemsLocked} className={btnCls("ghost")} onClick={() => set("additions", (o.additions ?? []).filter((_, j) => j !== i))}>
                        ×
                      </button>
                    </div>
                    ),
                  )}
                  {boletoFeeTotal > 0 ? (
                    <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-stone-50 px-3 py-2 text-sm dark:bg-white/[0.04]">
                      <span>
                        {BOLETO_FEE_LABEL} <span className="text-xs text-stone-500">(da aba Pagamento)</span>
                      </span>
                      <span className="tabular-nums">{formatBRL(boletoFeeTotal)}</span>
                    </div>
                  ) : null}
                  {!itemsLocked ? (
                    <button type="button" className="text-sm text-brand-800 underline dark:text-brand-200" onClick={() => set("additions", [...(o.additions ?? []), { label: "", amountCents: 0 }])}>
                      + acréscimo
                    </button>
                  ) : null}
                </div>
              </div>
            </section>
          ) : null}

          {tab === "servicos" ? (
            <section className="space-y-3">
              <p className="text-sm text-stone-600 dark:text-stone-400">Cada serviço gera tarefa na agenda e, se cobrado, entra no total uma única vez.</p>
              {services.map((s, i) => (
                <div key={i} className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2 rounded-2xl border border-stone-200 bg-white p-3 sm:grid-cols-6 dark:border-white/[0.06] dark:bg-stone-900">
                  <div className="min-[400px]:col-span-2">
                    <Lbl>Serviço</Lbl>
                    <select
                      className={inputCls}
                      value={s.serviceId}
                      onChange={(e) => {
                        const svc = options.services.find((x) => x.id === e.target.value);
                        setSvc(i, { serviceId: e.target.value, unitCents: svc?.priceCents ?? 0 });
                      }}
                    >
                      <option value="">Selecione…</option>
                      {options.services.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Lbl>Qtd.</Lbl>
                    <input type="number" min={1} className={cx(inputCls, "text-right")} value={s.quantity} onChange={(e) => setSvc(i, { quantity: Math.max(1, Math.trunc(Number(e.target.value) || 1)) })} />
                  </div>
                  <div>
                    <Lbl>Valor unit.</Lbl>
                    <MoneyInput cents={s.unitCents} onChange={(v) => setSvc(i, { unitCents: v ?? 0 })} />
                  </div>
                  <div>
                    <Lbl>Responsável</Lbl>
                    <select className={inputCls} value={s.responsibleId ?? ""} onChange={(e) => setSvc(i, { responsibleId: e.target.value || null })}>
                      <option value="">—</option>
                      {options.people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Lbl>Data</Lbl>
                    <input type="date" className={inputCls} value={s.scheduledDate ?? ""} onChange={(e) => setSvc(i, { scheduledDate: e.target.value || null })} />
                  </div>
                  <div className="min-[400px]:col-span-2">
                    <Lbl>Equipamento vinculado</Lbl>
                    <select className={inputCls} value={s.equipmentId ?? ""} onChange={(e) => setSvc(i, { equipmentId: e.target.value || null })}>
                      <option value="">—</option>
                      {options.equipment.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.code} · {x.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-[400px]:col-span-2 sm:col-span-3">
                    <Lbl>Descrição</Lbl>
                    <input className={inputCls} value={s.description ?? ""} onChange={(e) => setSvc(i, { description: e.target.value })} />
                  </div>
                  <label className="flex items-end gap-2 pb-2 text-sm">
                    <input type="checkbox" className="accent-brand-700" checked={s.charged} onChange={(e) => setSvc(i, { charged: e.target.checked })} /> Cobrar
                  </label>
                  <div className="min-[400px]:col-span-2 flex items-end justify-end sm:col-span-6">
                    <button type="button" className={btnCls("ghost", "text-red-700")} onClick={() => set("services", services.filter((_, j) => j !== i))}>
                      Remover
                    </button>
                  </div>
                </div>
              ))}
              <button type="button" className={btnCls("secondary")} onClick={() => set("services", [...services, { serviceId: "", quantity: 1, unitCents: 0, charged: true, scheduledDate: o.deliveryDate ?? o.eventDate ?? null }])}>
                + Adicionar serviço
              </button>
            </section>
          ) : null}

          {tab === "equipamentos" ? <EquipmentTab o={o} eqs={eqs} set={set} setEq={setEq} options={options} locked={itemsLocked} /> : null}

          {tab === "pagamento" ? (
            <section className="space-y-3">
              <p className="text-sm text-stone-600 dark:text-stone-400">Forma combinada (pode ser mista). Recebimentos reais são registrados depois, na tela do pedido.</p>
              {plan.map((p, i) => {
                const sim = p.method === "credit" ? simulateCredit(p.amountCents || 0, p.installments ?? 1, options.creditPolicy) : null;
                const deb = p.method === "debit" ? simulateDebit(p.amountCents || 0, options.creditPolicy) : null;
                const due = p.method === "boleto" && p.boleto?.issueDate ? (() => { try { return boletoDueDate(p.boleto!.issueDate, p.boleto!.days); } catch { return null; } })() : null;
                return (
                  <div key={i} className="@container space-y-2 rounded-2xl border border-stone-200 bg-white p-3 dark:border-white/[0.06] dark:bg-stone-900">
                    <div className="grid grid-cols-1 gap-2 @[22rem]:grid-cols-2 @[36rem]:grid-cols-4">
                      <div>
                        <Lbl>Forma</Lbl>
                        <select
                          className={inputCls}
                          value={p.method}
                          onChange={(e) => {
                            const m = e.target.value as PaymentMethod;
                            setPlan(i, { method: m, installments: 1, boleto: m === "boleto" ? { issueDate: todayISO(), days: options.boletoDefaultDays, idCode: "", code: "" } : null });
                          }}
                        >
                          {Object.entries(PAYMENT_METHOD_LABEL).map(([k, l]) => (
                            <option key={k} value={k}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <Lbl>Valor (antes de juros)</Lbl>
                        <MoneyInput cents={p.amountCents} onChange={(v) => setPlan(i, { amountCents: v ?? 0 })} />
                      </div>
                      {p.method === "credit" ? (
                        <div>
                          <Lbl>Parcelas</Lbl>
                          <select className={inputCls} value={p.installments ?? 1} onChange={(e) => setPlan(i, { installments: Number(e.target.value) })}>
                            {Array.from({ length: sim?.maxInstallments ?? 1 }, (_, k) => k + 1).map((n) => (
                              <option key={n} value={n}>
                                {n}x
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : null}
                      <div className="flex items-end justify-end sm:col-start-4">
                        <button type="button" className={btnCls("ghost", "text-red-700")} onClick={() => set("paymentPlan", plan.filter((_, j) => j !== i))}>
                          Remover
                        </button>
                      </div>
                    </div>
                    {p.method === "pix" && options.pixKey ? (
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        Chave PIX: <code className="rounded bg-stone-100 px-2 py-1 font-mono dark:bg-stone-800">{options.pixKey}</code>
                        <CopyButton value={options.pixKey} label="Copiar chave" />
                      </div>
                    ) : null}
                    {sim ? (
                      <div className="rounded bg-stone-50 p-2 text-xs dark:bg-stone-800">
                        <p>
                          Sem juros até {sim.interestFreeMax}x (valor {p.amountCents >= options.creditPolicy.thresholdCents ? "a partir de" : "abaixo de"} {formatBRL(options.creditPolicy.thresholdCents)}).
                        </p>
                        {sim.error ? <p className="text-red-700">{sim.error}</p> : null}
                        <p>
                          Base {formatBRL(sim.baseCents)} · juros {sim.interestBps === null ? "—" : bpsToPercentLabel(sim.interestBps)} = {formatBRL(sim.interestCents)} · total ao cliente {formatBRL(sim.totalCustomerCents)}
                        </p>
                        <p>Parcelas: {sim.installmentValues.map((c) => formatBRL(c)).join(" + ") || "—"}</p>
                        <p>
                          Taxa da operadora {sim.feeCents === null ? "não cadastrada" : formatBRL(sim.feeCents)} · líquido previsto {sim.netExpectedCents === null ? "—" : formatBRL(sim.netExpectedCents)}
                        </p>
                        {sim.pending.map((x) => (
                          <p key={x} className="font-medium text-amber-800">
                            Pendência: {x}
                          </p>
                        ))}
                      </div>
                    ) : null}
                    {deb ? (
                      <p className="text-xs text-stone-600">
                        Débito: taxa {deb.feeCents === null ? "não cadastrada (pendência)" : formatBRL(deb.feeCents)} · líquido previsto {deb.netExpectedCents === null ? "—" : formatBRL(deb.netExpectedCents)}
                      </p>
                    ) : null}
                    {p.method === "boleto" && p.boleto ? (
                      <div className="grid grid-cols-1 gap-2 @[22rem]:grid-cols-2 @[36rem]:grid-cols-4">
                        <div>
                          <Lbl>Emissão</Lbl>
                          <input type="date" className={inputCls} value={p.boleto.issueDate} onChange={(e) => setPlan(i, { boleto: { ...p.boleto!, issueDate: e.target.value } })} />
                        </div>
                        <div>
                          <Lbl>Prazo (dias corridos)</Lbl>
                          <input type="number" min={0} className={cx(inputCls, "text-right")} value={p.boleto.days} onChange={(e) => setPlan(i, { boleto: { ...p.boleto!, days: Math.max(0, Math.trunc(Number(e.target.value) || 0)) } })} />
                        </div>
                        <div>
                          <Lbl>Vencimento</Lbl>
                          <input type="date" className={inputCls} value={p.boleto.dueDateOverride ?? due ?? ""} onChange={(e) => setPlan(i, { boleto: { ...p.boleto!, dueDateOverride: e.target.value === due ? null : e.target.value } })} />
                        </div>
                        <div>
                          <Lbl>Taxa do boleto</Lbl>
                          <MoneyInput disabled={itemsLocked} ariaLabel={`Taxa do boleto ${i + 1}`} cents={p.boleto.feeCents ?? 0} onChange={(v) => setBoletoFee(i, v ?? 0)} />
                        </div>
                        <div>
                          <Lbl>Código do boleto</Lbl>
                          <input
                            className={inputCls}
                            inputMode="text"
                            maxLength={40}
                            placeholder="Ex.: 000123"
                            aria-label={`Código do boleto ${i + 1}`}
                            value={p.boleto.idCode ?? ""}
                            onChange={(e) => setPlan(i, { boleto: { ...p.boleto!, idCode: e.target.value } })}
                          />
                        </div>
                        <div className="min-[400px]:col-span-2 sm:col-span-2">
                          <Lbl>Linha digitável / código de barras (opcional)</Lbl>
                          <input className={inputCls} inputMode="numeric" value={p.boleto.code ?? ""} onChange={(e) => setPlan(i, { boleto: { ...p.boleto!, code: e.target.value } })} />
                        </div>
                        {p.boleto.dueDateOverride ? (
                          <div className="min-[400px]:col-span-2 sm:col-span-4">
                            <Lbl>Motivo do ajuste de vencimento (exige autorização)</Lbl>
                            <input className={inputCls} value={p.boleto.overrideReason ?? ""} onChange={(e) => setPlan(i, { boleto: { ...p.boleto!, overrideReason: e.target.value } })} />
                          </div>
                        ) : null}
                        <p className="min-[400px]:col-span-2 text-xs text-stone-500 sm:col-span-4">
                          O vencimento é calculado sozinho (emissão + prazo). A taxa do boleto é somada ao valor desta forma e ao total do pedido. A baixa ocorre somente com o recebimento confirmado.
                        </p>
                      </div>
                    ) : null}
                    {fe[`paymentPlan.${i}`] || fe[`paymentPlan.${i}.boleto`] ? <p className="text-xs text-red-700">{fe[`paymentPlan.${i}`] ?? fe[`paymentPlan.${i}.boleto`]}</p> : null}
                  </div>
                );
              })}
              <button type="button" className={btnCls("secondary")} onClick={() => set("paymentPlan", [...plan, { method: "pix", amountCents: Math.max(0, (totals?.dueTotalCents ?? 0) - planSum), installments: 1 }])}>
                + Forma de pagamento
              </button>
              {totals && plan.length && planSum !== totals.dueTotalCents ? (
                <Alert>
                  Soma combinada {formatBRL(planSum)} difere do total devido {formatBRL(totals.dueTotalCents)}
                  {totals.consignedPotentialCents ? " (consignado consumido será cobrado à parte)" : ""}.
                </Alert>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Lbl htmlFor="dn">Observações de entrega (vão para o PDF)</Lbl>
                  <textarea id="dn" rows={4} className={inputCls} value={o.deliveryNotes ?? ""} onChange={(e) => set("deliveryNotes", e.target.value)} />
                </div>
                <div>
                  <Lbl htmlFor="in">Observações internas (não vão para o PDF)</Lbl>
                  <textarea id="in" rows={4} className={inputCls} value={o.internalNotes ?? ""} onChange={(e) => set("internalNotes", e.target.value)} />
                </div>
              </div>
            </section>
          ) : null}
        </div>

        <aside className="space-y-3 lg:sticky lg:top-20 lg:self-start">
          <div className="rounded-2xl border border-stone-200 bg-white p-4 text-sm shadow-sm dark:border-white/[0.06] dark:bg-stone-900">
            <h2 className="mb-2 font-semibold">Resumo</h2>
            {totalsError ? <Alert tone="red">{totalsError}</Alert> : null}
            {totals ? (
              <dl className="space-y-1">
                <Row k="Vendas" v={totals.salesSubtotalCents} />
                <Row k="Potencial consignado" v={totals.consignedPotentialCents} muted />
                <Row k="Bonificação (cliente)" v={0} muted />
                <Row k="Serviços cobrados" v={totals.servicesTotalCents} />
                <Row k="Taxa de entrega" v={totals.deliveryFeeCents} />
                <Row k="Acréscimos" v={totals.additionsTotalCents} />
                <Row k="Desconto" v={-totals.discountCents} />
                <div className="mt-2 flex justify-between border-t border-stone-200 pt-2 text-base font-semibold dark:border-stone-700">
                  <dt>Total devido</dt>
                  <dd>
                    <Money cents={totals.dueTotalCents} />
                  </dd>
                </div>
                {options.canViewCosts ? (
                  <div className="mt-2 border-t border-dashed border-stone-200 pt-2 text-xs text-stone-600 dark:border-stone-700 dark:text-stone-400">
                    <p>Custo da venda {formatBRL(totals.saleCostCents)} · lucro estimado {formatBRL(totals.saleMargin.profitCents)}</p>
                    <p>
                      Margem {bpsToPercentLabel(totals.saleMargin.marginBps)} · markup {bpsToPercentLabel(totals.saleMargin.markupBps)} (mínima {bpsToPercentLabel(options.minMarginBps)})
                    </p>
                    <p>Custo da bonificação {formatBRL(totals.bonusCostCents)} · custo consignado (se consumido) {formatBRL(totals.consignedCostCents)}</p>
                  </div>
                ) : null}
                <p className="pt-1 text-xs text-stone-500">
                  Litros: venda {totals.litersSold} · consignado {totals.litersConsigned} · bonificação {totals.litersBonus}
                </p>
              </dl>
            ) : null}
          </div>
          <button type="button" onClick={save} disabled={saving} aria-busy={saving} className={btnCls("primary", "hidden w-full lg:inline-flex")}>
            {saving ? "Salvando…" : o.id ? "Salvar alterações" : "Salvar rascunho"}
          </button>
          <p className="text-xs text-stone-500">O rascunho só simula estoque. A confirmação (na tela do pedido) reserva estoque e equipamentos e congela os preços.</p>
        </aside>
      </div>

      {/* Celular e tablet: Voltar / Avançar / Salvar sempre ao alcance, acima do teclado. */}
      <div className="no-print sticky bottom-0 z-20 -mx-3 border-t border-stone-200 bg-stone-100/95 px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] backdrop-blur sm:-mx-6 sm:px-6 lg:hidden dark:border-white/10 dark:bg-stone-950/95">
        <div className="flex items-center gap-2">
          <button type="button" className={btnCls("secondary", "min-h-11 px-3")} disabled={tabIndex === 0} onClick={() => goTo(TABS[Math.max(0, tabIndex - 1)].key)}>
            <span aria-hidden>‹</span> Voltar
          </button>
          <button type="button" className={btnCls("secondary", "min-h-11 px-3")} disabled={tabIndex === TABS.length - 1} onClick={() => goTo(TABS[Math.min(TABS.length - 1, tabIndex + 1)].key)}>
            Avançar <span aria-hidden>›</span>
          </button>
          <button type="button" onClick={save} disabled={saving} aria-busy={saving} aria-label={saving ? "Salvando" : o.id ? "Salvar alterações" : "Salvar rascunho"} className={btnCls("primary", "min-h-11 flex-1 px-3 whitespace-nowrap")}>
            {saving ? "Salvando…" : "Salvar"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v, muted }: { k: string; v: number; muted?: boolean }) {
  return (
    <div className={cx("flex justify-between", muted && "text-stone-500")}>
      <dt>{k}</dt>
      <dd>
        <Money cents={v} />
      </dd>
    </div>
  );
}

// ─────────── Aba 1: dados principais ───────────

function MainTab({
  o,
  set,
  customer,
  setCustomer,
  people,
  fe,
  lockCustomer,
  cnpjPerms,
}: {
  o: OrderState;
  set: <K extends keyof OrderState>(k: K, v: OrderState[K]) => void;
  customer: Customer | null;
  setCustomer: (c: Customer | null) => void;
  people: { id: string; name: string }[];
  fe: Record<string, string>;
  lockCustomer: boolean;
  cnpjPerms: CnpjPermissions;
}) {
  const a = o.deliveryAddress ?? {};
  const setA = (k: keyof Address, v: string | number | null) => set("deliveryAddress", { ...a, [k]: v });
  const latestA = useRef(a);
  useEffect(() => {
    latestA.current = o.deliveryAddress ?? {};
  }, [o.deliveryAddress]);
  const cep = useCepLookup((r) => {
    const cur = latestA.current;
    set("deliveryAddress", {
      ...cur,
      zip: r.zip,
      street: r.street || cur.street,
      district: r.district || cur.district,
      city: r.city || cur.city,
      state: r.state || cur.state,
      lat: cur.lat ?? r.lat,
      lng: cur.lng ?? r.lng,
    });
  });
  const pick = (c: Customer) => {
    setCustomer(c);
    set("customerId", c.id);
    const addr = (c.address ?? {}) as Address;
    if (!o.deliveryAddress?.street && addr.street) set("deliveryAddress", { ...addr });
  };
  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-stone-200 bg-white p-3 dark:border-white/[0.06] dark:bg-stone-900">
        <h3 className="mb-2 text-sm font-semibold">Cliente</h3>
        {customer ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium">{customer.name}</div>
              <div className="text-xs text-stone-500">
                {customer.kind === "fixed" ? "Ponto fixo" : "Eventual"} · {customer.phone || "sem telefone"}
                {customer.document ? ` · ${formatTaxId(customer.document)}` : ""}
              </div>
            </div>
            {!lockCustomer ? (
              <button type="button" className={btnCls("secondary")} onClick={() => setCustomer(null)}>
                Trocar cliente
              </button>
            ) : null}
          </div>
        ) : (
          <CustomerPicker onPick={pick} cnpjPerms={cnpjPerms} />
        )}
        {fe.customerId ? <p className="mt-1 text-xs text-red-700">{fe.customerId}</p> : null}
      </div>

      <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3 rounded-2xl border border-stone-200 bg-white p-3 sm:grid-cols-4 dark:border-white/[0.06] dark:bg-stone-900">
        <h3 className="min-[400px]:col-span-2 text-sm font-semibold sm:col-span-4">Pedido e evento {customer?.kind === "fixed" ? "(opcional para ponto fixo)" : ""}</h3>
        <div>
          <Lbl>Data do pedido</Lbl>
          <input type="date" className={inputCls} value={o.orderDate} onChange={(e) => set("orderDate", e.target.value)} />
        </div>
        <div>
          <Lbl>Data do evento</Lbl>
          <input type="date" className={inputCls} value={o.eventDate ?? ""} onChange={(e) => set("eventDate", e.target.value || null)} />
        </div>
        <div>
          <Lbl>Início</Lbl>
          <input type="time" className={inputCls} value={o.eventStart ?? ""} onChange={(e) => set("eventStart", e.target.value || null)} />
        </div>
        <div>
          <Lbl>Término</Lbl>
          <input type="time" className={inputCls} value={o.eventEnd ?? ""} onChange={(e) => set("eventEnd", e.target.value || null)} />
        </div>
        <div className="min-[400px]:col-span-2 sm:col-span-4">
          <Lbl>Local do evento</Lbl>
          <input className={inputCls} value={o.eventLocation ?? ""} onChange={(e) => set("eventLocation", e.target.value)} />
        </div>
      </div>

      <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3 rounded-2xl border border-stone-200 bg-white p-3 sm:grid-cols-6 dark:border-white/[0.06] dark:bg-stone-900">
        <h3 className="min-[400px]:col-span-2 text-sm font-semibold sm:col-span-6">Endereço de entrega (fotografado no pedido)</h3>
        <div className="min-[400px]:col-span-2 sm:col-span-3">
          <Lbl>Rua</Lbl>
          <input className={inputCls} value={a.street ?? ""} onChange={(e) => setA("street", e.target.value)} />
        </div>
        <div>
          <Lbl>Número</Lbl>
          <input className={inputCls} value={a.number ?? ""} onChange={(e) => setA("number", e.target.value)} />
        </div>
        <div className="min-[400px]:col-span-2">
          <Lbl>Complemento</Lbl>
          <input className={inputCls} value={a.complement ?? ""} onChange={(e) => setA("complement", e.target.value)} />
        </div>
        <div className="min-[400px]:col-span-2">
          <Lbl>Bairro</Lbl>
          <input className={inputCls} value={a.district ?? ""} onChange={(e) => setA("district", e.target.value)} />
        </div>
        <div className="min-[400px]:col-span-2">
          <Lbl>Cidade</Lbl>
          <input className={inputCls} value={a.city ?? ""} onChange={(e) => setA("city", e.target.value)} />
        </div>
        <div>
          <Lbl>UF</Lbl>
          <input maxLength={2} className={inputCls} value={a.state ?? ""} onChange={(e) => setA("state", e.target.value.toUpperCase())} />
        </div>
        <div>
          <Lbl>CEP</Lbl>
          <input
            className={inputCls}
            inputMode="numeric"
            autoComplete="postal-code"
            value={a.zip ?? ""}
            onChange={(e) => {
              setA("zip", e.target.value);
              cep.check(e.target.value);
            }}
          />
          <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">{cep.hint}</p>
        </div>
        <div>
          <Lbl>Latitude</Lbl>
          <input inputMode="decimal" className={inputCls} value={a.lat ?? ""} onChange={(e) => setA("lat", e.target.value === "" ? null : Number(e.target.value))} />
        </div>
        <div>
          <Lbl>Longitude</Lbl>
          <input inputMode="decimal" className={inputCls} value={a.lng ?? ""} onChange={(e) => setA("lng", e.target.value === "" ? null : Number(e.target.value))} />
        </div>
      </div>

      <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3 rounded-2xl border border-stone-200 bg-white p-3 sm:grid-cols-4 dark:border-white/[0.06] dark:bg-stone-900">
        <h3 className="min-[400px]:col-span-2 text-sm font-semibold sm:col-span-4">Entrega, recolha e contato</h3>
        <div>
          <Lbl>Data de entrega</Lbl>
          <input type="date" className={inputCls} value={o.deliveryDate ?? ""} onChange={(e) => set("deliveryDate", e.target.value || null)} />
        </div>
        <div>
          <Lbl>Janela — início</Lbl>
          <input type="time" className={inputCls} value={o.deliveryWindowStart ?? ""} onChange={(e) => set("deliveryWindowStart", e.target.value || null)} />
        </div>
        <div>
          <Lbl>Janela — fim</Lbl>
          <input type="time" className={inputCls} value={o.deliveryWindowEnd ?? ""} onChange={(e) => set("deliveryWindowEnd", e.target.value || null)} />
        </div>
        <div>
          <Lbl>Entregador</Lbl>
          <select className={inputCls} value={o.driverId ?? ""} onChange={(e) => set("driverId", e.target.value || null)}>
            <option value="">—</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Lbl>Data de recolha</Lbl>
          <input type="date" className={inputCls} value={o.pickupDate ?? ""} onChange={(e) => set("pickupDate", e.target.value || null)} />
        </div>
        <div>
          <Lbl>Horário de recolha</Lbl>
          <input type="time" className={inputCls} value={o.pickupTime ?? ""} onChange={(e) => set("pickupTime", e.target.value || null)} />
        </div>
        <div>
          <Lbl>Contato no local</Lbl>
          <input className={inputCls} value={o.onsiteContactName ?? ""} onChange={(e) => set("onsiteContactName", e.target.value)} />
        </div>
        <div>
          <Lbl>Telefone no local</Lbl>
          <input inputMode="tel" className={inputCls} value={o.onsiteContactPhone ?? ""} onChange={(e) => set("onsiteContactPhone", e.target.value)} />
        </div>
        {o.eventDate && !o.pickupDate ? <p className="min-[400px]:col-span-2 text-xs text-stone-500 sm:col-span-4">Sem data de recolha: assume-se o dia seguinte ao evento ({addDays(o.eventDate, 1).split("-").reverse().join("/")}).</p> : null}
      </div>
    </section>
  );
}

function CustomerPicker({ onPick, cnpjPerms }: { onPick: (c: Customer) => void; cnpjPerms: CnpjPermissions }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Customer[]>([]);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      customerSearchAction(q).then((r) => r.ok && setList(r.data as Customer[]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  if (creating) return <QuickCustomer onPick={onPick} onCancel={() => setCreating(false)} cnpjPerms={cnpjPerms} />;
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input className={inputCls} placeholder="Buscar por nome, telefone ou documento" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar cliente" />
        <button type="button" className={btnCls("secondary", "whitespace-nowrap")} onClick={() => setCreating(true)}>
          Novo cliente
        </button>
      </div>
      <ul className="max-h-60 divide-y divide-stone-100 overflow-y-auto rounded border border-stone-200 dark:divide-stone-800 dark:border-stone-800">
        {list.map((c) => (
          <li key={c.id}>
            <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-brand-50 dark:hover:bg-stone-800" onClick={() => onPick(c)}>
              <span className="font-medium">{c.name}</span> <span className="text-xs text-stone-500">· {c.kind === "fixed" ? "Ponto fixo" : "Eventual"} · {c.phone}</span>
            </button>
          </li>
        ))}
        {!list.length ? <li className="px-3 py-2 text-sm text-stone-500">Nenhum cliente encontrado.</li> : null}
      </ul>
    </div>
  );
}

type QuickDraft = { kind: string; personType: "pf" | "pj"; name: string; legalName: string; phone: string; document: string; email: string; address: Address };

/** Cadastro rápido de cliente no pedido, com consulta de CNPJ e reaproveitamento de cadastro existente. */
function QuickCustomer({ onPick, onCancel, cnpjPerms }: { onPick: (c: Customer) => void; onCancel: () => void; cnpjPerms: CnpjPermissions }) {
  const [draft, setDraft] = useState<QuickDraft>({ kind: "event", personType: "pf", name: "", legalName: "", phone: "", document: "", email: "", address: {} });
  const [dups, setDups] = useState<{ id: string; name: string; kind: string; document: string; phone: string }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [target, setTarget] = useState<ExistingCustomer | null>(null);
  const [applyRegistered, setApplyRegistered] = useState(true);
  const [useAsDelivery, setUseAsDelivery] = useState(false);
  const [ie, setIe] = useState("");
  const [pending, start] = useTransition();
  const isPj = draft.personType === "pj";
  const up = (patch: Partial<QuickDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    if ("document" in patch || "phone" in patch) setDups(null);
  };
  const reset = () => {
    setLookup(null);
    setTarget(null);
    setUseAsDelivery(false);
    setIe("");
  };

  const registryAddress = (): Address => {
    if (!lookup) return {};
    const ra = lookup.data.address;
    const out: Address = {};
    for (const k of ["street", "number", "complement", "district", "city", "state", "zip"] as const) if (ra[k]) out[k] = ra[k]!;
    return out;
  };

  // Atualização cadastral de um cliente já existente (fluxo "Atualizar dados cadastrais").
  if (target && lookup) {
    const cur = { legalName: target.legalName, name: target.name, phone: target.phone, email: target.email };
    return (
      <UpdateExisting
        target={target}
        lookup={lookup}
        current={cur}
        onDone={(c) => onPick(c)}
        onCancel={() => {
          setTarget(null);
          setLookup(null);
        }}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2 sm:grid-cols-3">
        <div>
          <Lbl htmlFor="quick-kind">Tipo</Lbl>
          <select id="quick-kind" className={inputCls} value={draft.kind} onChange={(e) => up({ kind: e.target.value })}>
            <option value="event">Eventual</option>
            <option value="fixed">Ponto fixo</option>
          </select>
        </div>
        <div>
          <Lbl htmlFor="quick-person">Pessoa</Lbl>
          <select
            id="quick-person"
            className={inputCls}
            value={draft.personType}
            onChange={(e) => {
              up({ personType: e.target.value as "pf" | "pj", document: "" });
              reset();
            }}
          >
            <option value="pf">Física (CPF)</option>
            <option value="pj">Jurídica (CNPJ)</option>
          </select>
        </div>
        <TaxIdInput value={draft.document} onChange={(v) => up({ document: v })} kind={isPj ? "cnpj" : "cpf"} id="quick-document" error={fieldErr.document} />
        {isPj ? (
          <div className="min-[400px]:col-span-2 sm:col-span-3">
            <CnpjLookup
              taxId={draft.document}
              perms={cnpjPerms}
              onReset={reset}
              onUseExisting={(c) => onPick({ id: c.id, name: c.name, kind: c.kind, phone: c.phone, document: c.document, address: c.address })}
              onUpdateExisting={() => setTarget(null) /* o alvo chega junto do resultado, em onResult */}
              onResult={(r, t) => {
                setLookup(r);
                if (t) {
                  setTarget(t);
                  return;
                }
                setDraft((d) => fillEmptyFields(d, r.data));
              }}
            />
          </div>
        ) : null}
        <div className="sm:col-span-2">
          <Lbl htmlFor="quick-name">{isPj ? "Nome fantasia / como é conhecido" : "Nome"}</Lbl>
          <input id="quick-name" className={inputCls} value={draft.name} onChange={(e) => up({ name: e.target.value })} />
        </div>
        {isPj ? (
          <div>
            <Lbl htmlFor="quick-legal">Razão social</Lbl>
            <input id="quick-legal" className={inputCls} value={draft.legalName} onChange={(e) => up({ legalName: e.target.value })} />
          </div>
        ) : null}
        <div>
          <Lbl htmlFor="quick-phone">Telefone</Lbl>
          <input id="quick-phone" inputMode="tel" className={inputCls} value={draft.phone} onChange={(e) => up({ phone: e.target.value })} />
        </div>
        <div>
          <Lbl htmlFor="quick-email">E-mail</Lbl>
          <input id="quick-email" type="email" className={inputCls} value={draft.email} onChange={(e) => up({ email: e.target.value })} />
        </div>
      </div>

      {lookup && isPj ? (
        <div className="space-y-2">
          <RegistrySummary r={lookup} />
          <RegistryDiffPanel
            key={lookup.lookupId}
            current={{ legalName: draft.legalName, name: draft.name, phone: draft.phone, email: draft.email }}
            data={lookup.data}
            fields={["legalName", "name", "phone", "email"]}
            onApply={(v) => setDraft((d) => ({ ...d, ...v }))}
          />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-brand-700" checked={applyRegistered} onChange={(e) => setApplyRegistered(e.target.checked)} />
            Gravar o endereço da consulta como endereço cadastral
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-brand-700"
              checked={useAsDelivery}
              onChange={(e) => {
                setUseAsDelivery(e.target.checked);
                up({ address: e.target.checked ? registryAddress() : {} });
              }}
            />
            Usar também como endereço de entrega
          </label>
          {lookup.purpose === "fiscal" ? <StateRegistrationPicker data={lookup.data} value={ie} onChange={setIe} /> : null}
        </div>
      ) : null}

      {err ? <Alert tone="red">{err}</Alert> : null}
      {dups && dups.length ? (
        <Alert>
          <p className="font-medium">Possível cadastro duplicado (mesmo documento ou telefone):</p>
          <ul className="mt-1 space-y-1">
            {dups.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2">
                <span>
                  {d.name} · {d.phone || formatTaxId(d.document)}
                </span>
                <button type="button" className={btnCls("secondary")} onClick={() => onPick({ ...d, address: {} })}>
                  Usar cliente cadastrado
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs">Mesclar cadastros é feito em Clientes, com confirmação.</p>
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          className={btnCls("primary")}
          onClick={() =>
            start(async () => {
              setErr(null);
              setFieldErr({});
              if (draft.document) {
                const c = checkTaxId(draft.document, isPj ? "cnpj" : "cpf");
                if (!c.ok) {
                  setFieldErr({ document: c.message });
                  return;
                }
              }
              const document = cleanTaxId(draft.document);
              if (dups === null) {
                const r = await duplicateCheckAction(document, draft.phone);
                if (r.ok && r.data.length) {
                  setDups(r.data);
                  return;
                }
              }
              const payload = {
                kind: draft.kind,
                personType: draft.personType,
                name: draft.name,
                legalName: isPj ? draft.legalName : "",
                phone: draft.phone,
                document,
                email: draft.email,
                address: draft.address,
                registryLookupId: isPj && lookup && cleanTaxId(lookup.data.taxId) === document ? lookup.lookupId : null,
                applyRegisteredAddress: applyRegistered,
                stateRegistration: ie || null,
              };
              const r = await quickCustomerAction(payload);
              if (r.ok) {
                const newId = r.data as unknown as string;
                onPick({ id: newId, name: draft.name, kind: draft.kind, phone: draft.phone, document, address: draft.address });
              } else {
                setErr(r.error);
                if (r.fieldErrors) setFieldErr(r.fieldErrors);
              }
            })
          }
        >
          {dups?.length ? "Criar mesmo assim" : "Criar cliente"}
        </button>
        <button type="button" className={btnCls("ghost")} onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

/** Comparativo e confirmação da atualização cadastral de um cliente existente. */
function UpdateExisting({
  target,
  lookup,
  current,
  onDone,
  onCancel,
}: {
  target: ExistingCustomer;
  lookup: LookupResult;
  current: { legalName: string; name: string; phone: string; email: string };
  onDone: (c: Customer) => void;
  onCancel: () => void;
}) {
  const [fields, setFields] = useState<Record<string, string>>({});
  const [applyRegistered, setApplyRegistered] = useState(true);
  const [useAsDelivery, setUseAsDelivery] = useState(false);
  const [ie, setIe] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-2">
      <p className="text-sm">
        Atualização cadastral de <strong>{target.name}</strong>. Preços negociados, condições, contatos, observações e pedidos anteriores não são alterados.
      </p>
      <RegistrySummary r={lookup} />
      <RegistryDiffPanel key={lookup.lookupId} current={current} data={lookup.data} fields={["legalName", "name", "phone", "email"]} defaultUnchecked={["name", "phone", "email"]} onApply={setFields} />
      {Object.keys(fields).length ? <p className="text-xs text-stone-500">Campos escolhidos: {Object.keys(fields).join(", ")}.</p> : null}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="accent-brand-700" checked={applyRegistered} onChange={(e) => setApplyRegistered(e.target.checked)} />
        Atualizar endereço cadastral com a consulta
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="accent-brand-700" checked={useAsDelivery} onChange={(e) => setUseAsDelivery(e.target.checked)} />
        Usar também como endereço de entrega do cliente
      </label>
      {lookup.purpose === "fiscal" ? <StateRegistrationPicker data={lookup.data} value={ie} onChange={setIe} /> : null}
      {err ? <Alert tone="red">{err}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          className={btnCls("primary")}
          onClick={() =>
            start(async () => {
              setErr(null);
              const r = await updateCustomerRegistryAction({ customerId: target.id, lookupId: lookup.lookupId, fields, applyRegisteredAddress: applyRegistered, useAsDelivery, stateRegistration: ie || null });
              if (!r.ok) return setErr(r.error);
              const ra = lookup.data.address;
              const delivery = useAsDelivery ? { ...target.address, ...Object.fromEntries(Object.entries({ street: ra.street, number: ra.number, complement: ra.complement, district: ra.district, city: ra.city, state: ra.state, zip: ra.zip }).filter(([, v]) => v)) } : target.address;
              onDone({ id: target.id, name: fields.name ?? target.name, kind: target.kind, phone: fields.phone ?? target.phone, document: target.document, address: delivery });
            })
          }
        >
          Salvar atualização e usar este cliente
        </button>
        <button type="button" className={btnCls("secondary")} onClick={() => onDone({ id: target.id, name: target.name, kind: target.kind, phone: target.phone, document: target.document, address: target.address })}>
          Usar sem atualizar
        </button>
        <button type="button" className={btnCls("ghost")} onClick={onCancel}>
          Voltar
        </button>
      </div>
    </div>
  );
}

// ─────────── Aba 4: equipamentos ───────────

function EquipmentTab({
  o,
  eqs,
  set,
  setEq,
  options,
  locked,
}: {
  o: OrderState;
  eqs: Eqp[];
  set: <K extends keyof OrderState>(k: K, v: OrderState[K]) => void;
  setEq: (i: number, p: Partial<Eqp>) => void;
  options: FormOptions;
  locked: boolean;
}) {
  const [checks, setChecks] = useState<Record<number, string>>({});
  const check = async (i: number, e: Eqp) => {
    const r = await equipmentCheckAction(
      e.equipmentId,
      e.mode,
      { deliveryDate: o.deliveryDate ?? null, eventDate: o.eventDate ?? null, orderDate: o.orderDate, deliveryWindowStart: o.deliveryWindowStart ?? null, pickupDate: o.pickupDate ?? null, pickupTime: o.pickupTime ?? null },
      o.id ?? null,
    );
    const conflicts = r.ok ? r.data.conflicts : [];
    setChecks((c) => ({ ...c, [i]: !r.ok ? r.error : conflicts.length ? `Conflito com pedido(s) #${conflicts.map((x) => x.number).join(", #")}` : "Disponível no período." }));
  };
  return (
    <section className="space-y-3">
      <p className="text-sm text-stone-600 dark:text-stone-400">
        Itens individuais. Temporário: reservado da entrega à recolha. Fixo no cliente: mantém a custódia até a retirada formal (gera tarefa de retirada quando solicitada). A reserva é validada no servidor na confirmação.
      </p>
      {eqs.map((e, i) => (
        <div key={i} className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2 rounded-2xl border border-stone-200 bg-white p-3 sm:grid-cols-6 dark:border-white/[0.06] dark:bg-stone-900">
          <div className="min-[400px]:col-span-2">
            <Lbl>Equipamento</Lbl>
            <select disabled={locked} className={inputCls} value={e.equipmentId} onChange={(ev) => setEq(i, { equipmentId: ev.target.value })}>
              <option value="">Selecione…</option>
              {options.equipment.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.code} · {x.name} ({x.status === "available" ? "disponível" : x.status})
                </option>
              ))}
            </select>
          </div>
          <div>
            <Lbl>Modo</Lbl>
            <select disabled={locked} className={inputCls} value={e.mode} onChange={(ev) => setEq(i, { mode: ev.target.value as "temporary" | "fixed" })}>
              <option value="temporary">Temporário</option>
              <option value="fixed">Fixo no cliente</option>
            </select>
          </div>
          <div className="min-[400px]:col-span-2">
            <Lbl>Local</Lbl>
            <input disabled={locked} className={inputCls} value={e.location ?? ""} onChange={(ev) => setEq(i, { location: ev.target.value })} />
          </div>
          <div>
            <Lbl>Responsável</Lbl>
            <select disabled={locked} className={inputCls} value={e.responsibleId ?? ""} onChange={(ev) => setEq(i, { responsibleId: ev.target.value || null })}>
              <option value="">—</option>
              {options.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="min-[400px]:col-span-2 flex flex-wrap items-center gap-2 sm:col-span-6">
            <button type="button" disabled={!e.equipmentId} className={btnCls("secondary")} onClick={() => check(i, e)}>
              Verificar disponibilidade
            </button>
            {checks[i] ? <span className={cx("text-sm", checks[i].startsWith("Disponível") ? "text-emerald-700" : "text-red-700")}>{checks[i]}</span> : null}
            {!locked ? (
              <button type="button" className={btnCls("ghost", "ml-auto text-red-700")} onClick={() => set("equipment", eqs.filter((_, j) => j !== i))}>
                Remover
              </button>
            ) : null}
          </div>
        </div>
      ))}
      {!locked ? (
        <button type="button" className={btnCls("secondary")} onClick={() => set("equipment", [...eqs, { equipmentId: "", mode: "temporary", location: o.eventLocation ?? "" }])}>
          + Adicionar equipamento
        </button>
      ) : null}
    </section>
  );
}
