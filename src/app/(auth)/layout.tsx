import Image from "next/image";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 to-stone-100 p-4 dark:from-stone-950 dark:to-stone-900">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <Image src="/logo.svg" alt="JK CHOPP" width={56} height={56} priority />
          <h1 className="text-2xl font-bold tracking-wide text-brand-800 dark:text-brand-200">DISK CHOPP</h1>
          <p className="text-sm text-stone-600 dark:text-stone-400">Sistema operacional da JK CHOPP</p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-6 shadow-sm dark:border-stone-800 dark:bg-stone-900">{children}</div>
      </div>
    </main>
  );
}
