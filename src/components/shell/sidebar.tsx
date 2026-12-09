"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "../ui";
import { NAV } from "./nav";

export function NavLinks({ allowed, onNavigate }: { allowed: string[]; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <ul className="space-y-0.5">
      {NAV.filter((n) => allowed.includes(n.href)).map((n) => {
        const active = path === n.href || path.startsWith(`${n.href}/`);
        return (
          <li key={n.href}>
            <Link
              href={n.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cx(
                "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium",
                active ? "bg-brand-100 text-brand-900 dark:bg-brand-900/40 dark:text-brand-100" : "text-stone-700 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800",
              )}
            >
              <svg viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d={n.icon} />
              </svg>
              {n.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function MobileMenu({ allowed }: { allowed: string[] }) {
  return (
    <details className="group lg:hidden">
      <summary className="list-none rounded-md p-2 hover:bg-stone-100 dark:hover:bg-stone-800" aria-label="Abrir menu">
        <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </summary>
      <div className="absolute inset-x-0 top-14 z-40 border-b border-stone-200 bg-white p-3 shadow-lg dark:border-stone-800 dark:bg-stone-900">
        <NavLinks
          allowed={allowed}
          onNavigate={() => document.querySelectorAll("details[open]").forEach((d) => d.removeAttribute("open"))}
        />
      </div>
    </details>
  );
}
