"use client";

/**
 * Estado do app instalável compartilhado entre componentes: evento de instalação
 * (Android/Chrome/Edge), modo instalado e atualização disponível do service worker.
 */
type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

type PwaState = { prompt: BeforeInstallPromptEvent | null; installed: boolean; updateReady: boolean };

let state: PwaState = { prompt: null, installed: false, updateReady: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<PwaState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export const getState = () => state;
export const serverState: PwaState = { prompt: null, installed: false, updateReady: false };

export function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function isIos() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

let started = false;
/** Liga os ouvintes uma única vez por aba. */
export function startPwa() {
  if (started || typeof window === "undefined") return;
  started = true;
  set({ installed: isStandalone() });
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // mostramos o nosso botão em vez da faixa automática
    set({ prompt: e as BeforeInstallPromptEvent });
  });
  window.addEventListener("appinstalled", () => set({ prompt: null, installed: true }));
  window.matchMedia("(display-mode: standalone)").addEventListener("change", () => set({ installed: isStandalone() }));

  if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
  navigator.serviceWorker
    .register("/sw.js", { scope: "/", updateViaCache: "none" })
    .then((reg) => {
      const watch = (w: ServiceWorker | null) =>
        w?.addEventListener("statechange", () => {
          // Havia uma versão controlando a página: há atualização pronta.
          if (w.state === "activated" && navigator.serviceWorker.controller) set({ updateReady: true });
        });
      reg.addEventListener("updatefound", () => watch(reg.installing));
      // Procura versão nova ao voltar para o app (celular fica dias aberto).
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") reg.update().catch(() => {});
      });
    })
    .catch(() => {});
}

export async function promptInstall() {
  const p = state.prompt;
  if (!p) return "unavailable" as const;
  await p.prompt();
  const { outcome } = await p.userChoice;
  set({ prompt: null });
  return outcome;
}
