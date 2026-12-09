"use client";

import { useEffect, useSyncExternalStore } from "react";

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/** Conexão do aparelho (true no servidor: o aviso só aparece depois de hidratar). */
export function useOnline() {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

/** Erro de versão antiga em cache: arquivo JS/CSS que não existe mais depois de uma atualização. */
function isStaleBuild(error: unknown) {
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  return /ChunkLoadError|Loading chunk|Failed to load chunk|dynamically imported module|Server Action .* not found|Failed to find Server Action/i.test(msg);
}

export const RELOAD_KEY = "diskchopp:stale-reload";

/**
 * Tela de erro em português com ações claras. Também cobre a troca de versão:
 * se o aparelho ainda roda o pacote antigo, recarrega uma única vez sozinho.
 */
export function ErrorScreen({ error, retry, fullPage }: { error: unknown; retry: () => void; fullPage?: boolean }) {
  const online = useOnline();
  const digest = error && typeof error === "object" && "digest" in error ? String((error as { digest: unknown }).digest) : "";

  useEffect(() => {
    if (!isStaleBuild(error)) return;
    if (sessionStorage.getItem(RELOAD_KEY)) return;
    sessionStorage.setItem(RELOAD_KEY, "1");
    location.reload();
  }, [error]);

  return (
    <div className={fullPage ? "flex min-h-dvh items-center justify-center p-4" : "flex min-h-[60dvh] items-center justify-center py-8"}>
      <div role="alert" className="surface w-full max-w-md p-6 text-center">
        <div className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-brand-50 text-brand-700 dark:bg-brand-950 dark:text-brand-300" aria-hidden>
          <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            {online ? <path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0" /> : <path d="m2 2 20 20M8.5 16.4a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 4.3-2.6m5.4.1A10 10 0 0 1 19 12.9M1.4 9a16 16 0 0 1 4.3-2.8m4.4-1.1A16 16 0 0 1 22.6 9M12 20h.01" />}
          </svg>
        </div>
        <h1 className="text-lg font-bold">{online ? "Não foi possível carregar esta tela" : "Sem conexão com a internet"}</h1>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
          {online
            ? "O servidor não respondeu como esperado. Nenhum dado foi alterado por este erro. Tente novamente em instantes."
            : "Verifique o Wi-Fi ou os dados móveis. Nada é salvo sem confirmação do servidor; tente de novo quando a conexão voltar."}
        </p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <button type="button" onClick={() => retry()} className="btn-brand inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-semibold">
            Tentar novamente
          </button>
          <button
            type="button"
            onClick={() => location.reload()}
            className="inline-flex min-h-11 items-center justify-center rounded-full border border-stone-200 bg-white px-5 text-sm font-semibold dark:border-white/10 dark:bg-white/[0.04]"
          >
            Recarregar página
          </button>
          {/* Navegação completa (não SPA) de propósito: recarrega o app do zero após um erro. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className="inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-semibold text-brand-700 underline-offset-4 hover:underline dark:text-brand-400">
            Ir para o início
          </a>
        </div>
        {digest ? <p className="mt-4 text-xs text-stone-500">Código para o suporte: {digest}</p> : null}
      </div>
    </div>
  );
}
