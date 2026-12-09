"use client";

import { ErrorScreen } from "@/components/error-screen";
import "./globals.css";

/** Último recurso: falha no layout raiz. Documento próprio, segue o tema do aparelho. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="pt-BR" className="h-full antialiased">
      <body className="min-h-full">
        <title>DISK CHOPP</title>
        <ErrorScreen error={error} retry={retry} fullPage />
      </body>
    </html>
  );
}
