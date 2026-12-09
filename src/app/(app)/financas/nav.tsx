"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "@/components/ui";

const ITEMS = [
  { href: "/financas", label: "Contas e caixa" },
  { href: "/financas/receber", label: "A receber" },
  { href: "/financas/recebimentos", label: "Recebimentos" },
  { href: "/financas/cartoes", label: "Cartões" },
  { href: "/financas/receitas", label: "Receita e custo" },
  { href: "/financas/despesas", label: "Despesas" },
];

export function FinanceNav() {
  const path = usePathname();
  return (
    <nav className="no-print mb-4 flex gap-1 overflow-x-auto border-b border-stone-200 dark:border-stone-800" aria-label="Finanças">
      {ITEMS.map((i) => {
        const active = i.href === "/financas" ? path === i.href : path.startsWith(i.href);
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={cx("border-b-2 px-3 py-2 text-sm whitespace-nowrap", active ? "border-brand-700 font-semibold text-brand-800 dark:text-brand-200" : "border-transparent text-stone-600 hover:text-stone-900 dark:text-stone-400")}
          >
            {i.label}
          </Link>
        );
      })}
    </nav>
  );
}
