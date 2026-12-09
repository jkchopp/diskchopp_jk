"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "../ui";
import { NAV, type NavSection } from "./nav";

const SECTIONS: NavSection[] = ["Menu", "Operação", "Gestão", "Sistema"];

export function NavLinks({ allowed, onNavigate }: { allowed: string[]; onNavigate?: () => void }) {
  const path = usePathname();
  const items = NAV.filter((n) => allowed.includes(n.href));
  return (
    <div>
      {SECTIONS.map((section) => {
        const group = items.filter((n) => n.section === section);
        if (!group.length) return null;
        return (
          <div key={section}>
            <p className="nav-section">{section}</p>
            <ul className="space-y-1">
              {group.map((n) => {
                const active = path === n.href || path.startsWith(`${n.href}/`);
                return (
                  <li key={n.href}>
                    <Link
                      href={n.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cx(
                        "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all",
                        active
                          ? "btn-brand"
                          : "text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-white/[0.05] dark:hover:text-stone-100",
                      )}
                    >
                      <svg viewBox="0 0 24 24" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d={n.icon} />
                      </svg>
                      {n.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function MobileMenu({ allowed }: { allowed: string[] }) {
  return (
    <details className="group lg:hidden">
      <summary className="list-none rounded-full p-2 hover:bg-stone-200/60 dark:hover:bg-white/[0.06]" aria-label="Abrir menu">
        <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
          <path d="M4 7h16M4 12h16M4 17h10" />
        </svg>
      </summary>
      <div className="surface absolute inset-x-3 top-16 z-40 max-h-[75vh] overflow-y-auto p-3 shadow-2xl">
        <NavLinks
          allowed={allowed}
          onNavigate={() => document.querySelectorAll("details[open]").forEach((d) => d.removeAttribute("open"))}
        />
      </div>
    </details>
  );
}
