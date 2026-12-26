"use client";

import { useRef, useState } from "react";
import { btnCls, cx } from "@/components/ui";

type Via = "ambas" | "cliente" | "jk";

/**
 * Escolha de impressão do PDF (A4): cores e vias. Padrão: laranja econômico, 2 vias (Cliente + JK CHOPP).
 * "Imprimir" abre a tela de impressão do aparelho direto; "Abrir PDF" (inline) e "Baixar PDF" (attachment) usam o mesmo gerador. O nome do arquivo vem
 * do servidor no Content-Disposition (UTF-8) e também no atributo `download`, para desktop e Android.
 */
export function PdfOptions({ orderId, filenames }: { orderId: string; filenames: Record<Via, string> }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [cor, setCor] = useState<"laranja" | "pb">("laranja");
  const [via, setVia] = useState<Via>("ambas");
  const vias = via === "ambas" ? "2" : via;
  const href = `/pedidos/${orderId}/pdf?cor=${cor}&vias=${vias}`;
  const opt = (active: boolean) =>
    cx(
      "flex min-h-11 flex-1 items-center justify-center rounded-xl border px-3 text-center text-sm font-medium",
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
        className="m-auto max-h-[calc(100dvh-2rem)] w-[min(30rem,92vw)] overflow-y-auto rounded-3xl border border-stone-200 bg-white p-0 text-stone-900 shadow-2xl backdrop:bg-black/60 dark:border-white/10 dark:bg-stone-900 dark:text-stone-100"
        onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      >
        <div className="space-y-4 p-5">
          <h2 id="pdf-title" className="text-lg font-semibold">
            Ordem de serviço (A4)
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
            <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-3">
              <button type="button" aria-pressed={via === "ambas"} className={opt(via === "ambas")} onClick={() => setVia("ambas")}>
                2 vias
              </button>
              <button type="button" aria-pressed={via === "cliente"} className={opt(via === "cliente")} onClick={() => setVia("cliente")}>
                Via do Cliente
              </button>
              <button type="button" aria-pressed={via === "jk"} className={opt(via === "jk")} onClick={() => setVia("jk")}>
                Via da JK CHOPP
              </button>
            </div>
          </fieldset>
          <p className="break-words text-xs text-stone-500 dark:text-stone-400" data-testid="pdf-filename">
            Arquivo: {filenames[via]}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className={btnCls("ghost", "min-h-11")} onClick={() => ref.current?.close()}>
              Fechar
            </button>
            <a className={btnCls("secondary", "min-h-11")} href={`${href}&download=1`} download={filenames[via]}>
              Baixar PDF
            </a>
            <a className={btnCls("secondary", "min-h-11")} href={href} target="_blank" rel="noopener">
              Abrir PDF
            </a>
            <a className={btnCls("primary", "min-h-11")} href={`/imprimir/pedidos/${orderId}?cor=${cor}&vias=${vias}`} data-testid="pdf-print">
              Imprimir
            </a>
          </div>
        </div>
      </dialog>
    </>
  );
}
