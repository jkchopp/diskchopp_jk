"use client";

/** Botões "Expandir todos" / "Recolher todos" para os cartões de produto (elementos <details>). */
export function ExpandAll({ target }: { target: string }) {
  const set = (open: boolean) => document.querySelectorAll<HTMLDetailsElement>(`#${target} details[data-product]`).forEach((d) => (d.open = open));
  const cls = "rounded-full border border-stone-200 px-3 py-1.5 text-xs font-medium pointer-coarse:min-h-11 dark:border-white/10 hover:bg-stone-100 dark:hover:bg-white/[0.06]";
  return (
    <div className="flex gap-2">
      <button type="button" className={cls} onClick={() => set(true)}>
        Expandir todos
      </button>
      <button type="button" className={cls} onClick={() => set(false)}>
        Recolher todos
      </button>
    </div>
  );
}
