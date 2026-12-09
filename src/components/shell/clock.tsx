"use client";

import { useEffect, useState } from "react";

const fmtTime = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const fmtDate = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "long", year: "numeric" });

/** Relógio isolado: só este componente re-renderiza a cada segundo. */
export function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="flex flex-col items-end leading-tight" aria-live="off">
      <time className="text-sm font-semibold tabular" suppressHydrationWarning>
        {now ? fmtTime.format(now) : "--:--:--"}
      </time>
      <span className="hidden text-xs text-stone-500 capitalize sm:block dark:text-stone-400" suppressHydrationWarning>
        {now ? fmtDate.format(now) : ""}
      </span>
    </div>
  );
}
