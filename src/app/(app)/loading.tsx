/** Esqueleto exibido na hora durante a navegação (evita tela parada sem retorno). */
export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="animate-pulse space-y-4">
      <span className="sr-only">Carregando…</span>
      <div className="h-8 w-48 rounded-full bg-stone-200 dark:bg-white/[0.06]" />
      <div className="h-4 w-72 max-w-full rounded-full bg-stone-200 dark:bg-white/[0.06]" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="surface h-28" />
        ))}
      </div>
      <div className="surface h-64" />
    </div>
  );
}
