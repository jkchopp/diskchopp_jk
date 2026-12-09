"use client";

import { btnCls } from "@/components/ui";

export function PrintButton() {
  return (
    <button type="button" className={btnCls("secondary", "no-print")} onClick={() => window.print()}>
      Imprimir lista
    </button>
  );
}
