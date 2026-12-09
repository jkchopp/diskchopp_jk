/**
 * Service worker do app instalável. Gerado com a versão do build para que cada
 * implantação instale um worker novo e limpe os caches antigos.
 *
 * Regra: só arquivos estáticos públicos (JS/CSS com hash, fontes, ícones) vão para o cache.
 * Páginas, dados (pedidos, clientes, finanças), sessões, PDFs e APIs NUNCA são guardados:
 * sempre vêm do servidor; sem conexão, a navegação mostra a tela offline.
 */
export const dynamic = "force-static";

const VERSION = process.env.NEXT_PUBLIC_BUILD_VERSION ?? "dev";

const source = `
const VERSION = ${JSON.stringify(VERSION)};
const STATIC_CACHE = "diskchopp-static-" + VERSION;
const OFFLINE_URL = "/offline.html";
const PRECACHE = [OFFLINE_URL, "/logo.svg", "/icons/icon-192.png"];
const MAX_ENTRIES = 250;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: "reload" })))));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("diskchopp-") && k !== STATIC_CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

function isPublicStatic(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/logo.svg" ||
    url.pathname === "/favicon.ico" ||
    url.pathname === OFFLINE_URL
  );
}

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_ENTRIES; i++) await cache.delete(keys[i]);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    // Página sempre da rede (dados e sessão atualizados); offline: tela própria, sem dados.
    event.respondWith(fetch(req).catch(async () => (await caches.match(OFFLINE_URL)) || Response.error()));
    return;
  }

  if (!isPublicStatic(url) || url.search.includes("_rsc")) return; // demais pedidos: direto ao servidor

  event.respondWith(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.type === "basic" && !res.headers.get("set-cookie")) {
        cache.put(req, res.clone()).then(() => trim(cache));
      }
      return res;
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "version") event.source && event.source.postMessage({ version: VERSION });
});
`;

export function GET() {
  return new Response(source, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      "Service-Worker-Allowed": "/",
    },
  });
}
