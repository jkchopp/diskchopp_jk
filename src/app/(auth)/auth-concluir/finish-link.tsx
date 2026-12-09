"use client";

import { createBrowserClient } from "@supabase/ssr";
import Link from "next/link";
import { useEffect, useState } from "react";

export function FinishLink({ next, supabaseUrl, publishableKey }: { next: string; supabaseUrl: string; publishableKey: string }) {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    // Remove os tokens da barra de endereço/histórico imediatamente.
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    const access_token = params.get("access_token");
    const refresh_token = params.get("refresh_token");
    if (params.get("error") || !access_token || !refresh_token) {
      const expired = params.get("error_code") === "otp_expired";
      queueMicrotask(() =>
        setError(expired ? "Este link expirou ou já foi usado. Peça um novo convite à administração." : "Link inválido. Peça um novo convite à administração."),
      );
      return;
    }
    const supabase = createBrowserClient(supabaseUrl, publishableKey);
    supabase.auth.setSession({ access_token, refresh_token }).then(({ error: e }) => {
      if (e) setError("Não foi possível validar o link. Peça um novo convite à administração.");
      else window.location.replace(next);
    });
  }, [next, supabaseUrl, publishableKey]);

  if (error) {
    return (
      <div className="space-y-4 text-center">
        <p className="text-sm text-red-700 dark:text-red-400" role="alert">{error}</p>
        <Link href="/login" className="text-sm font-medium text-brand-700 underline dark:text-brand-300">Ir para o login</Link>
      </div>
    );
  }
  return <p className="text-center text-sm text-stone-600 dark:text-stone-400">Validando o link…</p>;
}
