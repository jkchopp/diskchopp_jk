"use client";

import { useEffect } from "react";

/**
 * Se o link de convite/recuperação do Supabase cair na página inicial (e daí no login), os tokens
 * chegam no fragmento (#access_token=...&type=recovery). Encaminha para a conclusão do link, que
 * valida a sessão e abre "definir senha". O fragmento nunca vai ao servidor.
 */
export function RecoveryRedirect() {
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    const type = h.get("type");
    if ((h.get("access_token") || h.get("error_code")) && (type === "recovery" || type === "invite" || h.get("error_code"))) {
      window.location.replace(`/auth-concluir?next=${encodeURIComponent("/definir-senha")}${window.location.hash}`);
    }
  }, []);
  return null;
}
