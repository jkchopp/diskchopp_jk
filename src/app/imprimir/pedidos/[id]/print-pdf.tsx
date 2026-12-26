"use client";

import { useEffect, useRef, useState } from "react";
import { btnCls } from "@/components/ui";

/**
 * Converte cada página do PDF em imagem (pdf.js, no próprio aparelho) e chama a impressão do navegador.
 * Assim a tela de impressão abre sozinha também no celular, onde PDF em iframe não imprime.
 */
export function PrintPdf({ src, back }: { src: string; back: string }) {
  const [pages, setPages] = useState<string[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const printed = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(src, { credentials: "same-origin", cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const data = new Uint8Array(await res.arrayBuffer());
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
        const task = pdfjs.getDocument({ data, standardFontDataUrl: "/pdfjs/standard_fonts/" });
        const doc = await task.promise;
        const out: string[] = [];
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n);
          // ~200 dpi: nítido no papel e leve no celular.
          const viewport = page.getViewport({ scale: 200 / 72 });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          await page.render({ canvas, viewport }).promise;
          const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
          if (!blob) throw new Error("render");
          out.push(URL.createObjectURL(blob));
        }
        await task.destroy();
        if (!cancelled) {
          setPages(out);
          setStatus("ready");
        }
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => () => pages.forEach((u) => URL.revokeObjectURL(u)), [pages]);

  const onLoaded = () => {
    if (printed.current) return;
    const imgs = [...document.querySelectorAll<HTMLImageElement>("img[data-page]")];
    if (imgs.length === pages.length && imgs.every((i) => i.complete && i.naturalWidth > 0)) {
      printed.current = true;
      setTimeout(() => window.print(), 150);
    }
  };

  return (
    <div className="print-root">
      <style>{`
        @page { size: A4; margin: 0; }
        @media print {
          html, body { background: #fff !important; }
          .no-print { display: none !important; }
          .print-root img { display: block; width: 210mm; height: 297mm; margin: 0; box-shadow: none; break-after: page; }
          .print-root img:last-child { break-after: auto; }
        }
      `}</style>
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 bg-white/90 px-4 py-3 backdrop-blur dark:border-white/10 dark:bg-stone-900/90">
        <span className="text-sm font-medium">
          {status === "loading" ? "Preparando impressão…" : status === "error" ? "Não foi possível preparar a impressão." : "Pronto para imprimir"}
        </span>
        <div className="flex gap-2">
          <a className={btnCls("ghost", "min-h-11")} href={back}>
            Voltar ao pedido
          </a>
          {status === "error" ? (
            <a className={btnCls("primary", "min-h-11")} href={src}>
              Abrir PDF
            </a>
          ) : (
            <button type="button" className={btnCls("primary", "min-h-11")} disabled={status !== "ready"} onClick={() => window.print()}>
              Imprimir
            </button>
          )}
        </div>
      </div>
      <div className="mx-auto flex max-w-[210mm] flex-col gap-4 p-4 print:max-w-none print:gap-0 print:p-0">
        {pages.map((u, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={u} data-page={i + 1} src={u} alt={`Página ${i + 1}`} onLoad={onLoaded} className="w-full bg-white shadow-md" />
        ))}
      </div>
    </div>
  );
}
