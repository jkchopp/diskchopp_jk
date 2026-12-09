"use client";

import { useSyncExternalStore } from "react";

const fmtTime = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const fmtDate = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "long", year: "numeric" });

// Fonte externa: um único intervalo de 1 s compartilhado; o valor muda a cada segundo.
function subscribe(cb: () => void) {
  const t = setInterval(cb, 1000);
  return () => clearInterval(t);
}
const snapshot = () => Math.floor(Date.now() / 1000);
const serverSnapshot = () => 0;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1); // "Quarta-feira, 09 de dezembro de 2026"

/** Relógio isolado: só este componente re-renderiza a cada segundo. */
export function Clock({ date = "auto" }: { date?: "auto" | "always" }) {
  const sec = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const now = sec ? new Date(sec * 1000) : null;
  return (
    <div className={date === "always" ? "flex flex-col leading-tight" : "flex flex-col items-end leading-tight"} aria-live="off">
      <time className="text-sm font-semibold tabular">{now ? fmtTime.format(now) : "--:--:--"}</time>
      <span className={`${date === "always" ? "block" : "hidden md:block"} text-xs text-stone-500 dark:text-stone-400`}>{now ? cap(fmtDate.format(now)) : ""}</span>
    </div>
  );
}
