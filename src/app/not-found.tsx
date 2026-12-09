import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <div className="surface w-full max-w-md p-6 text-center">
        <h1 className="text-lg font-bold">Página não encontrada</h1>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">O endereço não existe ou o registro foi removido.</p>
        <Link href="/" className="btn-brand mt-5 inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-semibold">
          Ir para o início
        </Link>
      </div>
    </div>
  );
}
