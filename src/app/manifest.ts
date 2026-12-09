import type { MetadataRoute } from "next";

/** Aplicativo instalável (PWA). `id` estável: não mude, ou os aparelhos verão um app novo. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/?app=diskchopp",
    name: "DISK CHOPP · JK CHOPP",
    short_name: "DISK CHOPP",
    description: "Sistema operacional interno da JK CHOPP",
    lang: "pt-BR",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#0b0b0b",
    theme_color: "#c94402",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
