import Image from "next/image";

/** Telas de entrada: sempre no visual escuro da marca (degradê cobre → preto, cartão de vidro). */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="dark relative flex min-h-screen items-center justify-center overflow-hidden bg-stone-950 p-4 text-stone-50">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(70rem 40rem at 50% -15%, rgb(193 68 2 / 0.75), rgb(110 38 4 / 0.45) 35%, transparent 70%), radial-gradient(30rem 20rem at 50% 115%, rgb(232 80 2 / 0.25), transparent 70%)",
        }}
      />
      <div aria-hidden className="pointer-events-none absolute top-[-14rem] left-1/2 size-[28rem] -translate-x-1/2 rounded-full border border-brand-400/15" />
      <div aria-hidden className="pointer-events-none absolute top-[-10rem] left-1/2 size-[20rem] -translate-x-1/2 rounded-full border border-brand-400/20" />
      <div className="relative w-full max-w-md">
        <div className="mb-7 flex flex-col items-center gap-3 text-center">
          <Image src="/logo.svg" alt="JK CHOPP" width={64} height={64} priority className="drop-shadow-[0_10px_30px_rgb(232_80_2/0.55)]" />
          <h1 className="text-3xl font-extrabold tracking-wide">DISK CHOPP</h1>
          <p className="text-sm text-stone-300">Sistema operacional da JK CHOPP</p>
        </div>
        <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-7 shadow-2xl backdrop-blur-xl">{children}</div>
      </div>
    </main>
  );
}
