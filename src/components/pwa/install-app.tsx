"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { RELOAD_KEY } from "../error-screen";
import { getState, isIos, promptInstall, serverState, startPwa, subscribe } from "./store";

function usePwa() {
  return useSyncExternalStore(subscribe, getState, () => serverState);
}
const useMounted = () => useSyncExternalStore(noop, () => true, () => false);
function noop() {
  return () => {};
}

/** Registra o service worker e mostra o aviso de nova versão. Fica no layout raiz. */
export function PwaRuntime() {
  const { updateReady } = usePwa();
  useEffect(() => {
    startPwa();
    // O app abriu normalmente: libera nova recarga automática em caso de versão antiga.
    sessionStorage.removeItem(RELOAD_KEY);
  }, []);
  if (!updateReady) return null;
  return (
    <div role="status" className="no-print fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-stone-200 bg-white p-3 text-sm shadow-2xl dark:border-white/10 dark:bg-stone-900">
      <span className="flex-1">Nova versão do DISK CHOPP disponível. Salve o que estiver editando e atualize.</span>
      <button type="button" onClick={() => location.reload()} className="btn-brand min-h-11 shrink-0 rounded-full px-4 font-semibold">
        Atualizar
      </button>
    </div>
  );
}

const PhoneIcon = () => (
  <svg viewBox="0 0 24 24" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2M11 18h2M12 7v6m-3-3 3 3 3-3" />
  </svg>
);

/**
 * "Instalar aplicativo": instalação nativa onde o navegador oferece (Android, Chrome, Edge),
 * instruções no iPhone/iPad e nada quando o app já está aberto instalado.
 * `menu`: item compacto do menu (some quando não há o que fazer). `settings`: cartão completo.
 */
export function InstallApp({ variant }: { variant: "menu" | "settings" }) {
  const mounted = useMounted();
  const { prompt, installed } = usePwa();
  const [showIos, setShowIos] = useState(false);
  const [result, setResult] = useState("");
  if (!mounted) return null;
  const ios = isIos();

  if (installed) {
    return variant === "settings" ? <p className="text-sm text-emerald-700 dark:text-emerald-400">O aplicativo está instalado e aberto neste aparelho.</p> : null;
  }
  if (!prompt && !ios && variant === "menu") return null;

  const btn =
    variant === "menu"
      ? "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-stone-700 hover:bg-stone-200/70 dark:text-stone-300 dark:hover:bg-white/[0.06]"
      : "btn-brand inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold";

  return (
    <div className="space-y-2">
      {prompt || ios ? (
        <button
          type="button"
          className={btn}
          aria-expanded={ios ? showIos : undefined}
          onClick={async () => {
            if (prompt) {
              const outcome = await promptInstall();
              setResult(outcome === "accepted" ? "Instalando… o ícone aparecerá na tela inicial." : "Instalação cancelada. Você pode instalar depois por aqui.");
            } else setShowIos((v) => !v);
          }}
        >
          <PhoneIcon />
          Instalar aplicativo
        </button>
      ) : (
        <p className="text-sm text-stone-600 dark:text-stone-400">
          Este navegador não ofereceu a instalação automática. No Chrome ou Edge, abra o menu do navegador (⋮) e escolha <strong>Instalar aplicativo</strong> ou{" "}
          <strong>Adicionar à tela inicial</strong>. No iPhone, use o Safari.
        </p>
      )}
      {showIos ? (
        <ol className="list-decimal space-y-1 rounded-xl border border-stone-200 bg-stone-50 p-3 pl-8 text-sm dark:border-white/10 dark:bg-white/[0.03]">
          <li>No Safari, toque em <strong>Compartilhar</strong> (quadrado com seta para cima).</li>
          <li>Role e toque em <strong>Adicionar à Tela de Início</strong>.</li>
          <li>Confirme em <strong>Adicionar</strong>. Abra o DISK CHOPP pelo ícone.</li>
        </ol>
      ) : null}
      {result ? (
        <p role="status" className="text-sm text-stone-600 dark:text-stone-400">
          {result}
        </p>
      ) : null}
    </div>
  );
}
