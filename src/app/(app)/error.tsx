"use client";

import { ErrorScreen } from "@/components/error-screen";

/** Erro dentro do sistema: mantém menu e cabeçalho, com tentar de novo. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen error={error} retry={retry} />;
}
