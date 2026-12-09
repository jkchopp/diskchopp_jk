import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { formatBRL } from "@/domain/money";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export const inputCls =
  "block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm shadow-sm placeholder:text-stone-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 focus:outline-none disabled:bg-stone-100 aria-[invalid=true]:border-red-500 dark:border-stone-700 dark:bg-stone-900 dark:disabled:bg-stone-800";

const btnBase =
  "inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";
export const btnVariants = {
  primary: "bg-brand-700 text-white hover:bg-brand-800",
  secondary: "border border-stone-300 bg-white text-stone-800 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100 dark:hover:bg-stone-800",
  danger: "bg-red-700 text-white hover:bg-red-800",
  ghost: "text-stone-700 hover:bg-stone-100 dark:text-stone-200 dark:hover:bg-stone-800",
};
export type BtnVariant = keyof typeof btnVariants;
export const btnCls = (v: BtnVariant = "primary", extra?: string) => cx(btnBase, btnVariants[v], extra);

export function LinkButton({ variant = "secondary", className, ...p }: ComponentProps<typeof Link> & { variant?: BtnVariant }) {
  return <Link {...p} className={btnCls(variant, className)} />;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">{subtitle}</p> : null}
      </div>
      {actions ? <div className="no-print flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("rounded-lg border border-stone-200 bg-white shadow-sm dark:border-stone-800 dark:bg-stone-900", className)}>
      {title || actions ? (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 px-4 py-3 dark:border-stone-800">
          {title ? <h2 className="text-sm font-semibold">{title}</h2> : <span />}
          {actions}
        </header>
      ) : null}
      <div className="p-4">{children}</div>
    </section>
  );
}

const tones = {
  gray: "bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-200",
  blue: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
  green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  yellow: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  red: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200",
  purple: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
} as const;
const toneAlias: Record<string, keyof typeof tones> = { neutral: "gray", info: "blue", success: "green", warning: "yellow", danger: "red" };
export type Tone = keyof typeof tones;

export function Badge({ tone = "gray", children }: { tone?: Tone | string; children: ReactNode }) {
  return <span className={cx("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", tones[(tone as Tone) in tones ? (tone as Tone) : (toneAlias[tone] ?? "gray")])}>{children}</span>;
}

export function StatusBadge({ labels, tones: toneMap, value }: { labels: Record<string, string>; tones?: Record<string, string>; value: string | null | undefined }) {
  if (!value) return null;
  return <Badge tone={toneMap?.[value] ?? "gray"}>{labels[value] ?? value}</Badge>;
}

export function Money({ cents, className }: { cents: number | null | undefined; className?: string }) {
  if (cents === null || cents === undefined) return <span className="text-stone-400">—</span>;
  return <span className={cx("tabular whitespace-nowrap", cents < 0 && "text-red-700 dark:text-red-400", className)}>{formatBRL(cents)}</span>;
}

export function Table({ head, children, empty, foot }: { head: ReactNode[]; children: ReactNode; empty?: boolean; foot?: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-stone-200 bg-white dark:border-stone-800 dark:bg-stone-900">
      <table className="min-w-full divide-y divide-stone-200 text-sm dark:divide-stone-800">
        <thead className="bg-stone-50 text-left text-xs font-semibold tracking-wide text-stone-600 uppercase dark:bg-stone-950 dark:text-stone-400">
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className="px-3 py-2 whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
          {empty ? (
            <tr>
              <td colSpan={head.length} className="px-3 py-8 text-center text-stone-500">
                Nenhum registro encontrado.
              </td>
            </tr>
          ) : (
            children
          )}
        </tbody>
        {foot ? <tfoot className="bg-stone-50 font-semibold dark:bg-stone-950">{foot}</tfoot> : null}
      </table>
    </div>
  );
}

export function Td({ children, className, num, colSpan }: { children?: ReactNode; className?: string; num?: boolean; colSpan?: number }) {
  return (
    <td colSpan={colSpan} className={cx("px-3 py-2 align-top", num && "text-right tabular whitespace-nowrap", className)}>
      {children}
    </td>
  );
}

export function Stat({ label, value, hint, href }: { label: string; value: ReactNode; hint?: ReactNode; href?: string }) {
  const body = (
    <>
      <div className="text-xs font-medium text-stone-500 uppercase dark:text-stone-400">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular">{value}</div>
      {hint ? <div className="mt-1 text-xs text-stone-500 dark:text-stone-400">{hint}</div> : null}
    </>
  );
  const cls = "block rounded-lg border border-stone-200 bg-white p-4 shadow-sm dark:border-stone-800 dark:bg-stone-900";
  return href ? (
    <Link href={href} className={cx(cls, "hover:border-brand-400 focus-visible:border-brand-500")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function Pagination({ page, pageSize, total, params, basePath }: { page: number; pageSize: number; total: number; params: Record<string, string | undefined>; basePath: string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    q.set("page", String(p));
    return `${basePath}?${q.toString()}`;
  };
  return (
    <nav className="no-print mt-3 flex items-center justify-between text-sm" aria-label="Paginação">
      <span className="text-stone-600 dark:text-stone-400">
        {total} registro(s) · página {page} de {pages}
      </span>
      <div className="flex gap-2">
        {page > 1 ? <LinkButton href={href(page - 1)}>Anterior</LinkButton> : null}
        {page < pages ? <LinkButton href={href(page + 1)}>Próxima</LinkButton> : null}
      </div>
    </nav>
  );
}

export function FilterBar({ children, action }: { children: ReactNode; action: string }) {
  return (
    <form method="get" action={action} className="no-print mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end" role="search">
      {children}
      <button className={btnCls("secondary")} type="submit">
        Filtrar
      </button>
    </form>
  );
}

export function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-stone-600 dark:text-stone-400">
      {label}
      {children}
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-dashed border-stone-300 p-6 text-center text-sm text-stone-500 dark:border-stone-700">{children}</p>;
}

export function Alert({ tone = "yellow", children }: { tone?: "yellow" | "red" | "blue" | "green"; children: ReactNode }) {
  const c = {
    yellow: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100",
    red: "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100",
    blue: "border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-100",
    green: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100",
  }[tone];
  return (
    <div role={tone === "red" ? "alert" : "status"} className={cx("rounded-md border px-3 py-2 text-sm", c)}>
      {children}
    </div>
  );
}

export function DL({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
      {items
        .filter(([, v]) => v !== null && v !== undefined && v !== "")
        .map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-stone-500 dark:text-stone-400">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
    </dl>
  );
}

export function Tabs({ tabs, current, base }: { tabs: { key: string; label: string }[]; current: string; base: string }) {
  return (
    <nav className="no-print mb-4 flex gap-1 overflow-x-auto border-b border-stone-200 dark:border-stone-800" aria-label="Abas">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={`${base}${base.includes("?") ? "&" : "?"}tab=${t.key}`}
          aria-current={t.key === current ? "page" : undefined}
          className={cx(
            "border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap",
            t.key === current ? "border-brand-600 text-brand-800 dark:text-brand-200" : "border-transparent text-stone-600 hover:text-stone-900 dark:text-stone-400",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
