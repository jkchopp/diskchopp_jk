"use client";

import { ErrorScreen } from "@/components/error-screen";

/** Erro antes do menu existir (ex.: sessão/banco indisponível ao abrir o app). */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen error={error} retry={retry} fullPage />;
}
