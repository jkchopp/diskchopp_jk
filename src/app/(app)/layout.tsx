import Image from "next/image";
import Link from "next/link";
import { Clock } from "@/components/shell/clock";
import { NAV } from "@/components/shell/nav";
import { MobileMenu, NavLinks } from "@/components/shell/sidebar";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { requirePageCtx } from "@/server/auth/current";
import { logoutAction } from "./actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requirePageCtx();
  const allowed = NAV.filter((n) => n.perms.some((p) => user.permissions.includes(p))).map((n) => n.href);
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_1fr]">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        Pular para o conteúdo
      </a>
      <aside className="no-print hidden border-r border-stone-200 bg-white lg:block dark:border-stone-800 dark:bg-stone-900">
        <div className="sticky top-0 flex h-screen flex-col">
          <Link href="/" className="flex items-center gap-2 px-4 py-4">
            <Image src="/logo.svg" alt="" width={32} height={32} />
            <span className="leading-tight">
              <span className="block text-base font-bold tracking-wide text-brand-800 dark:text-brand-200">DISK CHOPP</span>
              <span className="block text-[11px] text-stone-500">JK CHOPP</span>
            </span>
          </Link>
          <nav className="flex-1 overflow-y-auto px-2 pb-4" aria-label="Menu principal">
            <NavLinks allowed={allowed} />
          </nav>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-stone-200 bg-white/95 px-3 backdrop-blur sm:px-5 dark:border-stone-800 dark:bg-stone-900/95">
          <MobileMenu allowed={allowed} />
          <Link href="/" className="flex items-center gap-2 lg:hidden">
            <Image src="/logo.svg" alt="" width={26} height={26} />
            <span className="text-sm font-bold text-brand-800 dark:text-brand-200">DISK CHOPP</span>
          </Link>
          <div className="ml-auto flex items-center gap-3">
            <Clock />
            <div className="hidden text-right leading-tight md:block">
              <div className="text-sm font-medium">{user.name}</div>
              <div className="text-xs text-stone-500">
                {user.roleName}
                {user.isDemo ? " · demonstração" : ""}
              </div>
            </div>
            <ThemeToggle theme={user.theme} />
            <form action={logoutAction}>
              <button type="submit" className="rounded-md px-2 py-1.5 text-sm text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800">
                Sair
              </button>
            </form>
          </div>
        </header>
        <main id="conteudo" className="mx-auto w-full max-w-7xl flex-1 p-3 sm:p-5">
          {children}
        </main>
      </div>
    </div>
  );
}
