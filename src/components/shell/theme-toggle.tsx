"use client";

import { useTransition } from "react";
import { setThemeAction } from "@/app/(app)/actions";

export function ThemeToggle({ theme }: { theme: string }) {
  const [pending, start] = useTransition();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={next === "dark" ? "Ativar tema escuro" : "Ativar tema claro"}
      title={next === "dark" ? "Tema escuro" : "Tema claro"}
      className="grid size-10 place-items-center rounded-full border border-stone-200 bg-white text-stone-600 transition-colors hover:text-brand-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-stone-300 dark:hover:text-brand-400"
      onClick={() => {
        document.documentElement.classList.toggle("dark", next === "dark");
        start(async () => {
          await setThemeAction(next);
        });
      }}
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
        {theme === "dark" ? <path d="M12 4V2m0 20v-2m8-8h2M2 12h2m13.7-5.7 1.4-1.4M4.9 19.1l1.4-1.4m0-11.4L4.9 4.9m14.2 14.2-1.4-1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10" /> : <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8" />}
      </svg>
    </button>
  );
}
