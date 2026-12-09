import type { Metadata, Viewport } from "next";
import { PwaRuntime } from "@/components/pwa/install-app";
import { getCurrentUser } from "@/server/auth/current";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "DISK CHOPP", template: "%s · DISK CHOPP" },
  description: "Sistema operacional interno da JK CHOPP",
  robots: { index: false, follow: false },
  applicationName: "DISK CHOPP",
  appleWebApp: { capable: true, title: "DISK CHOPP", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/apple-touch-icon.png", icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }] },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content", themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#0b0b0b" }, { media: "(prefers-color-scheme: light)", color: "#efefef" }] };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Tema salvo por usuário (no servidor): sem piscar e sem script inline.
  const user = await getCurrentUser().catch(() => null);
  const dark = user?.theme === "dark";
  return (
    <html lang="pt-BR" className={`h-full antialiased ${dark ? "dark" : ""}`}>
      <body className="min-h-full">
        {children}
        <PwaRuntime />
      </body>
    </html>
  );
}
