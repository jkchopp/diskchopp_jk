import Image from "next/image";
import Link from "next/link";
import { InstallApp } from "@/components/pwa/install-app";
import { Clock } from "@/components/shell/clock";
import { NAV } from "@/components/shell/nav";
import { MobileMenu, NavLinks } from "@/components/shell/sidebar";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { requirePageCtx } from "@/server/auth/current";
import { logoutAction } from "./actions";

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function Brand({ compact }: { compact?: boolean }) {
  return (
    <Link href="/" className="flex min-w-0 items-center gap-2.5" aria-label="DISK CHOPP — início">
      <Image src="/logo.svg" alt="" width={compact ? 30 : 36} height={compact ? 30 : 36} />
      <span className="leading-tight max-[359px]:hidden">
        <span className={compact ? "block text-sm font-extrabold tracking-wide" : "block text-[17px] font-extrabold tracking-wide"}>DISK CHOPP</span>
        {compact ? null : <span className="block text-[11px] font-medium text-stone-500 dark:text-stone-400">JK CHOPP</span>}
      </span>
    </Link>
  );
}

const LogoutIcon = () => (
  <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3" />
  </svg>
);

function UserCard({ name, role }: { name: string; role: string }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <span className="btn-brand grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold" aria-hidden>
        {initials(name)}
      </span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-sm font-semibold">{name}</span>
        <span className="block truncate text-xs text-stone-500 dark:text-stone-400">{role}</span>
      </span>
    </div>
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requirePageCtx();
  const allowed = NAV.filter((n) => n.perms.some((p) => user.permissions.includes(p))).map((n) => n.href);
  const firstName = user.name.trim().split(/\s+/)[0];
  const role = `${user.roleName}${user.isDemo ? " · demonstração" : ""}`;
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-stone-900">
        Pular para o conteúdo
      </a>
      <aside className="no-print hidden p-3 lg:block">
        <div className="surface sticky top-3 flex h-[calc(100dvh-1.5rem)] flex-col">
          <div className="px-5 pt-5 pb-2">
            <Brand />
          </div>
          <nav className="flex-1 overflow-y-auto px-3 pb-3" aria-label="Menu principal">
            <NavLinks allowed={allowed} />
          </nav>
          <div className="px-3">
            <InstallApp variant="menu" />
          </div>
          <div className="m-3 flex items-center gap-2 rounded-2xl border border-stone-200 bg-stone-50 p-3 dark:border-white/[0.06] dark:bg-white/[0.03]">
            <UserCard name={user.name} role={role} />
            <form action={logoutAction}>
              <button type="submit" title="Sair" aria-label="Sair" className="grid size-10 place-items-center rounded-full text-stone-500 transition-colors hover:bg-stone-200/70 hover:text-brand-700 dark:text-stone-400 dark:hover:bg-white/[0.06] dark:hover:text-brand-400">
                <LogoutIcon />
              </button>
            </form>
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center gap-2 bg-stone-100/80 px-2 pt-[env(safe-area-inset-top)] backdrop-blur-xl sm:gap-3 sm:px-6 lg:bg-transparent lg:pt-3 dark:bg-stone-950/80 lg:dark:bg-transparent">
          <div className="flex h-16 min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <MobileMenu allowed={allowed}>
              <div className="mx-3 mt-2 space-y-3 rounded-2xl border border-stone-200 bg-stone-50 p-3 dark:border-white/[0.06] dark:bg-white/[0.03]">
                <div className="flex items-center gap-2">
                  <UserCard name={user.name} role={role} />
                  <ThemeToggle theme={user.theme} />
                </div>
                <Clock date="always" />
                <div className="flex flex-col gap-2">
                  <InstallApp variant="menu" />
                  <form action={logoutAction}>
                    <button type="submit" className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-stone-700 hover:bg-stone-200/70 dark:text-stone-300 dark:hover:bg-white/[0.06]">
                      <LogoutIcon />
                      Sair
                    </button>
                  </form>
                </div>
              </div>
            </MobileMenu>
            <div className="min-w-0 md:hidden">
              <Brand compact />
            </div>
            <div className="hidden min-w-0 md:block">
              <p className="truncate text-lg font-bold tracking-tight">Olá, {firstName}!</p>
              <p className="truncate text-xs text-stone-500 dark:text-stone-400">Acompanhe a operação da JK CHOPP em tempo real.</p>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
              <div className="rounded-full border border-stone-200 bg-white px-3 py-1.5 sm:px-4 dark:border-white/10 dark:bg-white/[0.04]">
                <Clock />
              </div>
              <ThemeToggle theme={user.theme} />
            </div>
          </div>
        </header>
        <main id="conteudo" className="mx-auto w-full max-w-7xl min-w-0 flex-1 px-3 pt-4 pb-[calc(2rem+env(safe-area-inset-bottom))] sm:px-6">
          {children}
        </main>
      </div>
    </div>
  );
}
