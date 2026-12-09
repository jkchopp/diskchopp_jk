"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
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

/** Gaveta lateral (celular e tablet em retrato): fecha ao escolher, com Esc, no fundo ou ao trocar de tela. */
export function MobileMenu({ allowed, children }: { allowed: string[]; children?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const path = usePathname();
  const close = () => ref.current?.close();
  useEffect(() => {
    ref.current?.close();
  }, [path]);
  return (
    <>
      <button
        type="button"
        onClick={() => ref.current?.showModal()}
        aria-label="Abrir menu"
        aria-haspopup="dialog"
        aria-controls="menu-principal"
        className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-stone-200/60 lg:hidden dark:hover:bg-white/[0.06]"
      >
        <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
          <path d="M4 7h16M4 12h16M4 17h10" />
        </svg>
      </button>
      <dialog
        ref={ref}
        id="menu-principal"
        aria-label="Menu principal"
        className="drawer fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(20rem,88vw)] max-w-none overflow-hidden border-r border-stone-200 bg-white p-0 text-stone-900 shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-[2px] dark:border-white/10 dark:bg-stone-900 dark:text-stone-100"
        onClick={(e) => {
          if (e.target === e.currentTarget) close(); // toque no fundo escurecido
        }}
      >
        <div className="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
          <div className="flex items-center justify-between px-4 pt-3">
            <span className="text-sm font-extrabold tracking-wide">DISK CHOPP</span>
            <button type="button" onClick={close} aria-label="Fechar menu" className="grid size-11 place-items-center rounded-full hover:bg-stone-100 dark:hover:bg-white/[0.06]">
              <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          {children}
          <nav className="flex-1 overflow-y-auto overscroll-contain px-3 pb-4" aria-label="Seções">
            <NavLinks allowed={allowed} onNavigate={close} />
          </nav>
        </div>
      </dialog>
    </>
  );
}
