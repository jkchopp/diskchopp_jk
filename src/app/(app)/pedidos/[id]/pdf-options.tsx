"use client";

import { useRef, useState } from "react";
import { btnCls, cx } from "@/components/ui";

/** Escolha de impressão do PDF (A4): cor e vias. Padrão: laranja econômico, 2 vias. */
export function PdfOptions({ orderId }: { orderId: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [cor, setCor] = useState<"laranja" | "pb">("laranja");
  const [vias, setVias] = useState<"2" | "1">("2");
  const href = `/pedidos/${orderId}/pdf?cor=${cor}&vias=${vias}`;
  const opt = (active: boolean) =>
    cx(
      "flex min-h-11 flex-1 items-center justify-center rounded-xl border px-3 text-sm font-medium",
      active ? "border-brand-600 bg-brand-50 text-brand-800 dark:bg-brand-500/10 dark:text-brand-200" : "border-stone-200 dark:border-white/10",
    );
  return (
    <>
      <button type="button" className={btnCls("secondary")} onClick={() => ref.current?.showModal()}>
        PDF
      </button>
      <dialog
        ref={ref}
        aria-labelledby="pdf-title"
        className="m-auto max-h-[calc(100dvh-2rem)] w-[min(28rem,92vw)] overflow-y-auto rounded-3xl border border-stone-200 bg-white p-0 text-stone-900 shadow-2xl backdrop:bg-black/60 dark:border-white/10 dark:bg-stone-900 dark:text-stone-100"
        onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      >
        <div className="space-y-4 p-5">
          <h2 id="pdf-title" className="text-lg font-semibold">
            PDF do pedido (A4)
          </h2>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Cores</legend>
            <div className="flex gap-2">
              <button type="button" aria-pressed={cor === "laranja"} className={opt(cor === "laranja")} onClick={() => setCor("laranja")}>
                Laranja econômico
              </button>
              <button type="button" aria-pressed={cor === "pb"} className={opt(cor === "pb")} onClick={() => setCor("pb")}>
                Preto e branco
              </button>
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Vias</legend>
            <div className="flex gap-2">
              <button type="button" aria-pressed={vias === "2"} className={opt(vias === "2")} onClick={() => setVias("2")}>
                2 vias (JK + cliente)
              </button>
              <button type="button" aria-pressed={vias === "1"} className={opt(vias === "1")} onClick={() => setVias("1")}>
                1 via
              </button>
            </div>
          </fieldset>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className={btnCls("ghost", "min-h-11")} onClick={() => ref.current?.close()}>
              Fechar
            </button>
            <a className={btnCls("secondary", "min-h-11")} href={href} download>
              Baixar PDF
            </a>
            <a className={btnCls("primary", "min-h-11")} href={href} target="_blank" rel="noopener">
              Abrir / imprimir
            </a>
          </div>
        </div>
      </dialog>
    </>
  );
}
