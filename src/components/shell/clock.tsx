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

/** Relógio isolado: só este componente re-renderiza a cada segundo. */
export function Clock() {
  const sec = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const now = sec ? new Date(sec * 1000) : null;
  return (
    <div className="flex flex-col items-end leading-tight" aria-live="off">
      <time className="text-sm font-semibold tabular">{now ? fmtTime.format(now) : "--:--:--"}</time>
      <span className="hidden text-xs text-stone-500 capitalize sm:block dark:text-stone-400">{now ? fmtDate.format(now) : ""}</span>
    </div>
  );
}
