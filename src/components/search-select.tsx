"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Field } from "./forms";
import { cx, inputCls } from "./ui";

export interface SearchOption {
  value: string;
  label: string;
  /** Texto menor abaixo do nome (cidade, telefone, razão social…). */
  hint?: string;
  /** Título do grupo (ex.: "Sugestões"). */
  group?: string;
}

/** Minúsculas e sem acentos: "GAÚCHO" e "gaucho" se encontram. */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const MAX_SHOWN = 60;

/**
 * Seleção com pesquisa (lista longa de clientes). A lista abre logo abaixo do campo
 * (sem sobrepor), funciona dentro de diálogos e no celular, e envia o valor por um
 * campo oculto quando recebe `name`.
 */
export function SearchSelect({
  options,
  value: controlled,
  defaultValue = "",
  onChange,
  name,
  placeholder = "Selecione",
  emptyLabel,
  searchPlaceholder = "Pesquisar por nome, telefone ou documento",
  disabled,
  required,
  id,
  ariaLabel,
  ariaInvalid,
  ariaDescribedBy,
}: {
  options: SearchOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  name?: string;
  placeholder?: string;
  /** Opção "vazia" selecionável (ex.: "Nenhum"); omitida quando não informada. */
  emptyLabel?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  ariaLabel?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
}) {
  const [inner, setInner] = useState(defaultValue);
  const value = controlled ?? inner;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const indexed = useMemo(
    () =>
      options.map((o) => {
        const text = `${o.label} ${o.hint ?? ""}`;
        const key = fold(text);
        return { o, key, words: key.split(/[^a-z0-9]+/).filter(Boolean), digits: text.replace(/\D/g, "") };
      }),
    [options],
  );
  const filtered = useMemo(() => {
    const t = fold(q);
    const d = q.replace(/\D/g, "");
    if (!t) return options;
    const terms = t.split(/[^a-z0-9]+/).filter(Boolean);
    const hits = indexed.filter(({ words, digits }) => (terms.length && terms.every((w) => words.some((x) => x.startsWith(w)))) || (d.length >= 3 && digits.includes(d)));
    // Quem tem a frase inteira (ou começa por ela) aparece primeiro.
    const rank = (h: (typeof hits)[number]) => (h.key.startsWith(t) ? 0 : h.key.includes(t) ? 1 : 2);
    // A ordem dos grupos (ex.: Sugestões antes de Todos) é mantida.
    const groups = [...new Set(options.map((o) => o.group ?? ""))];
    const g = (h: (typeof hits)[number]) => groups.indexOf(h.o.group ?? "");
    return hits
      .map((h, i) => ({ h, i, r: rank(h) }))
      .sort((x, y) => g(x.h) - g(y.h) || x.r - y.r || x.i - y.i)
      .map(({ h }) => h.o);
  }, [q, options, indexed]);
  const shown = filtered.slice(0, MAX_SHOWN);
  const items: SearchOption[] = emptyLabel !== undefined && !q ? [{ value: "", label: emptyLabel }, ...shown] : shown;
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const choose = (v: string) => {
    if (controlled === undefined) setInner(v);
    onChange?.(v);
    setOpen(false);
    setQ("");
  };

  return (
    <div ref={boxRef} className="relative">
      {name ? <input type="hidden" name={name} value={value} /> : null}
      {/* Campo nativo invisível só para a validação "obrigatório" do navegador. */}
      {required ? <input tabIndex={-1} aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-0" required value={value} onChange={() => undefined} /> : null}
      <button
        type="button"
        id={id}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-invalid={ariaInvalid || undefined}
        aria-describedby={ariaDescribedBy}
        onClick={() => setOpen((v) => !v)}
        className={cx(inputCls, "flex items-center justify-between gap-2 text-left")}
      >
        <span className={cx("min-w-0 truncate", !current && "text-stone-400 dark:text-stone-500")}>{current ? current.label : value === "" && emptyLabel ? emptyLabel : placeholder}</span>
        <svg aria-hidden viewBox="0 0 20 20" className="size-4 shrink-0 text-stone-500">
          <path fill="currentColor" d="M5.3 7.3a1 1 0 0 1 1.4 0L10 10.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 0-1.4Z" />
        </svg>
      </button>
      {open ? (
        <div className="mt-1 rounded-xl border border-stone-200 bg-white p-2 shadow-lg dark:border-white/10 dark:bg-stone-900">
          <input
            ref={searchRef}
            type="search"
            className={inputCls}
            placeholder={searchPlaceholder}
            value={q}
            role="combobox"
            aria-controls={listId}
            aria-expanded
            aria-label="Pesquisar"
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, items.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (items[active]) choose(items[active].value);
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
          />
          <ul id={listId} role="listbox" className="mt-2 max-h-72 overflow-y-auto overscroll-contain">
            {items.map((o, i) => {
              const header = o.group && (i === 0 || items[i - 1].group !== o.group) ? o.group : null;
              return (
                <li key={`${o.group ?? ""}:${o.value}`} role="presentation">
                  {header ? <div className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-stone-500">{header}</div> : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={o.value === value}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(o.value)}
                    className={cx(
                      "block w-full rounded-lg px-2 py-2 text-left text-sm pointer-coarse:py-2.5",
                      i === active ? "bg-brand-50 dark:bg-white/[0.06]" : "",
                      o.value === value ? "font-semibold" : "",
                    )}
                  >
                    <span className="block">{o.label}</span>
                    {o.hint ? <span className="block text-xs text-stone-500 dark:text-stone-400">{o.hint}</span> : null}
                  </button>
                </li>
              );
            })}
            {!items.length ? <li className="px-2 py-3 text-sm text-stone-500">Nenhum resultado para “{q}”.</li> : null}
          </ul>
          {filtered.length > MAX_SHOWN ? <p className="px-2 pt-2 text-xs text-stone-500">Mostrando {MAX_SHOWN} de {filtered.length}. Digite para refinar.</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** SearchSelect com rótulo e erro de campo, no lugar de SelectField. */
export function SearchSelectField({ label, name, hint, className, ...rest }: { label: string; name: string; hint?: ReactNode; className?: string } & Omit<Parameters<typeof SearchSelect>[0], "name" | "id" | "ariaInvalid" | "ariaDescribedBy">) {
  return (
    <Field label={label} name={name} hint={hint} className={className}>
      {(a) => <SearchSelect name={name} id={a.id} ariaInvalid={a["aria-invalid"]} ariaDescribedBy={a["aria-describedby"]} {...rest} />}
    </Field>
  );
}
