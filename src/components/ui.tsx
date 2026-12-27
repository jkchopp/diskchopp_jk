import Link from "next/link";
import { Children, cloneElement, Fragment, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { formatBRL } from "@/domain/money";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export const inputCls =
  "block w-full rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-sm pointer-coarse:min-h-11 pointer-coarse:text-base placeholder:text-stone-400 transition-colors focus:border-brand-500 focus:bg-white focus:ring-4 focus:ring-brand-500/15 focus:outline-none disabled:opacity-60 aria-[invalid=true]:border-red-500 dark:border-white/[0.08] dark:bg-white/[0.04] dark:placeholder:text-stone-500 dark:focus:bg-white/[0.06]";

const btnBase =
  "inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-all pointer-coarse:min-h-11 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";
export const btnVariants = {
  primary: "btn-brand",
  secondary: "border border-stone-200 bg-white text-stone-800 hover:border-stone-300 hover:bg-stone-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-stone-100 dark:hover:bg-white/[0.08]",
  danger: "bg-red-700 text-white hover:bg-red-800",
  ghost: "text-stone-700 hover:bg-stone-200/60 dark:text-stone-200 dark:hover:bg-white/[0.06]",
};
export type BtnVariant = keyof typeof btnVariants;
export const btnCls = (v: BtnVariant = "primary", extra?: string) => cx(btnBase, btnVariants[v], extra);

export function LinkButton({ variant = "secondary", className, ...p }: ComponentProps<typeof Link> & { variant?: BtnVariant }) {
  return <Link {...p} className={btnCls(variant, className)} />;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-[28px]">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">{subtitle}</p> : null}
      </div>
      {actions ? <div className="no-print flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("surface", className)}>
      {title || actions ? (
        <header className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-1">
          {title ? <h2 className="text-base font-semibold tracking-tight">{title}</h2> : <span />}
          {actions}
        </header>
      ) : null}
      <div className="p-5">{children}</div>
    </section>
  );
}

const tones = {
  gray: "bg-stone-100 text-stone-700 ring-stone-200 dark:bg-white/[0.06] dark:text-stone-200 dark:ring-white/10",
  blue: "bg-blue-50 text-blue-800 ring-blue-200 dark:bg-blue-500/10 dark:text-blue-200 dark:ring-blue-400/20",
  green: "bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-200 dark:ring-emerald-400/20",
  yellow: "bg-brand-50 text-brand-800 ring-brand-200 dark:bg-brand-500/10 dark:text-brand-200 dark:ring-brand-400/20",
  red: "bg-red-50 text-red-800 ring-red-200 dark:bg-red-500/10 dark:text-red-200 dark:ring-red-400/20",
  purple: "bg-violet-50 text-violet-800 ring-violet-200 dark:bg-violet-500/10 dark:text-violet-200 dark:ring-violet-400/20",
} as const;
const toneAlias: Record<string, keyof typeof tones> = { neutral: "gray", info: "blue", success: "green", warning: "yellow", danger: "red" };
export type Tone = keyof typeof tones;

export function Badge({ tone = "gray", children }: { tone?: Tone | string; children: ReactNode }) {
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset", tones[(tone as Tone) in tones ? (tone as Tone) : (toneAlias[tone] ?? "gray")])}>{children}</span>;
}

export function StatusBadge({ labels, tones: toneMap, value }: { labels: Record<string, string>; tones?: Record<string, string>; value: string | null | undefined }) {
  if (!value) return null;
  return <Badge tone={toneMap?.[value] ?? "gray"}>{labels[value] ?? value}</Badge>;
}

export function Money({ cents, className }: { cents: number | null | undefined; className?: string }) {
  if (cents === null || cents === undefined) return <span className="text-stone-400">—</span>;
  return <span className={cx("tabular whitespace-nowrap", cents < 0 && "text-red-700 dark:text-red-400", className)}>{formatBRL(cents)}</span>;
}

/** Texto simples de um cabeçalho (rótulo das células no modo cartão do celular). */
function headText(h: ReactNode): string {
  if (typeof h === "string" || typeof h === "number") return String(h);
  if (Array.isArray(h)) return h.map(headText).join("");
  if (isValidElement<{ children?: ReactNode }>(h)) return headText(h.props.children);
  return "";
}

type TdProps = { children?: ReactNode; className?: string; num?: boolean; colSpan?: number; label?: string };

/** Injeta o rótulo da coluna em cada <Td> das linhas (ordem das colunas, considerando colSpan). */
function labelRows(children: ReactNode, labels: string[]): ReactNode {
  return Children.map(children, (row) => {
    if (!isValidElement<{ children?: ReactNode }>(row) || row.type !== "tr") return row;
    let col = 0;
    // Células dentro de fragmentos condicionais (<>…</>) contam como colunas normais.
    const flat = (nodes: ReactNode): ReactNode[] =>
      Children.toArray(nodes).flatMap((n) => (isValidElement<{ children?: ReactNode }>(n) && n.type === Fragment ? flat(n.props.children) : [n]));
    const cells = flat(row.props.children).map((cell) => {
      if (!isValidElement<TdProps>(cell)) return cell;
      const span = cell.props.colSpan ?? 1;
      const label = span > 1 ? "" : (labels[col] ?? "");
      col += span;
      return cell.type === Td && cell.props.label === undefined ? cloneElement(cell as ReactElement<TdProps>, { label }) : cell;
    });
    return cloneElement(row, {}, cells);
  });
}

/**
 * Tabela padrão. Em telas estreitas (< 640 px) vira cartões: cada linha é um bloco e
 * cada célula mostra o nome da coluna. `stack={false}` mantém a grade com rolagem
 * interna (só a tabela rola, nunca a página).
 */
/** Largura mínima (por nº de colunas) abaixo da qual a tabela vira cartões — ver globals.css. */
function stackClass(cols: number) {
  return cols <= 4 ? "rt-s" : cols <= 6 ? "rt-m" : cols <= 8 ? "rt-l" : "rt-xl";
}

export function Table({ head, children, empty, foot, stack = true }: { head: ReactNode[]; children: ReactNode; empty?: boolean; foot?: ReactNode; stack?: boolean }) {
  const labels = head.map(headText);
  return (
    <div data-cols={head.length} className={cx("surface max-w-full overflow-x-auto overscroll-x-contain", stack && "rtable", stack && stackClass(head.length))}>
      <table className="min-w-full text-sm">
        <thead className="text-left text-xs font-medium text-stone-500 dark:text-stone-400">
          <tr className="border-b border-stone-200/80 dark:border-white/[0.06]">
            {head.map((h, i) => (
              <th key={i} scope="col" className="px-4 py-3 whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100 dark:divide-white/[0.05] [&>tr]:transition-colors [&>tr:hover]:bg-stone-50 dark:[&>tr:hover]:bg-white/[0.03]">
          {empty ? (
            <tr>
              <td colSpan={head.length} className="px-4 py-10 text-center text-stone-500 dark:text-stone-400">
                Nenhum registro encontrado.
              </td>
            </tr>
          ) : stack ? (
            labelRows(children, labels)
          ) : (
            children
          )}
        </tbody>
        {foot ? <tfoot className="border-t border-stone-200/80 font-semibold dark:border-white/[0.06]">{stack ? labelRows(foot, labels) : foot}</tfoot> : null}
      </table>
    </div>
  );
}

export function Td({ children, className, num, colSpan, label }: TdProps) {
  return (
    <td colSpan={colSpan} data-label={label || undefined} className={cx("px-4 py-3 align-top", num && "text-right tabular whitespace-nowrap", className)}>
      {children}
    </td>
  );
}

export function Stat({ label, value, hint, href }: { label: string; value: ReactNode; hint?: ReactNode; href?: string }) {
  const body = (
    <>
      <div className="flex items-center gap-2 text-sm font-medium text-stone-500 dark:text-stone-400">
        <span className="size-1.5 rounded-full bg-brand-600 shadow-[0_0_10px_2px_rgb(232_80_2/0.6)]" aria-hidden />
        {label}
      </div>
      <div className="mt-3 text-[19px] leading-none font-bold tracking-tight whitespace-nowrap tabular @[11rem]:text-[22px] @[14rem]:text-[26px]">{value}</div>
      {hint ? <div className="mt-2 text-xs text-stone-500 dark:text-stone-400">{hint}</div> : null}
    </>
  );
  const cls = "surface @container block min-w-0 p-4 sm:p-5";
  return href ? (
    <Link href={href} className={cx(cls, "transition-colors hover:border-brand-400/60 focus-visible:border-brand-500 dark:hover:border-brand-500/40")}>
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
    <label className="flex flex-col gap-1.5 text-xs font-medium text-stone-600 dark:text-stone-400">
      {label}
      {children}
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-stone-300 p-8 text-center text-sm text-stone-500 dark:border-white/10 dark:text-stone-400">{children}</p>;
}

export function Alert({ tone = "yellow", children }: { tone?: "yellow" | "red" | "blue" | "green"; children: ReactNode }) {
  const c = {
    yellow: "border-brand-200 bg-brand-50 text-brand-900 dark:border-brand-500/25 dark:bg-brand-500/10 dark:text-brand-100",
    red: "border-red-200 bg-red-50 text-red-900 dark:border-red-500/25 dark:bg-red-500/10 dark:text-red-100",
    blue: "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-500/25 dark:bg-blue-500/10 dark:text-blue-100",
    green: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-100",
  }[tone];
  return (
    <div role={tone === "red" ? "alert" : "status"} className={cx("rounded-xl border px-4 py-3 text-sm", c)}>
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
    <nav className="no-print mb-5 flex w-fit max-w-full gap-1 overflow-x-auto rounded-full border border-stone-200 bg-white p-1 dark:border-white/[0.08] dark:bg-white/[0.03]" aria-label="Abas">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={`${base}${base.includes("?") ? "&" : "?"}tab=${t.key}`}
          aria-current={t.key === current ? "page" : undefined}
          className={cx(
            "rounded-full px-4 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
            t.key === current ? "btn-brand" : "text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-white/[0.06] dark:hover:text-stone-100",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
