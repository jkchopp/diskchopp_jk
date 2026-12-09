import type { Metadata } from "next";
import Link from "next/link";
import { addDays, formatDateBR, isISODate, todayISO } from "@/domain/dates";
import { TASK_KIND_LABEL, TASK_STATUS_LABEL, type TaskKind, type TaskStatus } from "@/domain/labels";
import { Badge } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { driverDay, getRoute, listDrivers } from "@/server/services/agenda";
import { CompleteTask } from "../forms";

export const metadata: Metadata = { title: "Minhas entregas" };

const MOD: Record<string, string> = { sale: "venda", consignment: "consignado", bonus: "bonificação" };

export default async function DriverPage({ searchParams }: { searchParams: Promise<{ date?: string; driver?: string }> }) {
  const ctx = await requirePageCtx(["agenda.execute", "agenda.view"]);
  const sp = await searchParams;
  const date = sp.date && isISODate(sp.date) ? sp.date : todayISO();
  const full = can(ctx, "agenda.view");
  const drivers = full ? await listDrivers(ctx) : [];
  const driverId = full && sp.driver ? sp.driver : ctx.user.id;
  const [tasks, route] = await Promise.all([driverDay(ctx, date, driverId), getRoute(ctx, date, driverId)]);
  const released = route.route?.status === "released" || route.route?.status === "executed";
  const doneCount = tasks.filter((t) => t.status === "done").length;
  return (
    <div className="mx-auto max-w-xl">
      <header className="mb-3">
        <h1 className="text-xl font-semibold">Entregas e recolhas</h1>
        <div className="flex items-center gap-2 text-sm">
          <Link href={`/agenda/motorista?date=${addDays(date, -1)}${full ? `&driver=${driverId}` : ""}`} className="px-2 text-lg" aria-label="Dia anterior">
            ‹
          </Link>
          <strong>{formatDateBR(date)}</strong>
          <Link href={`/agenda/motorista?date=${addDays(date, 1)}${full ? `&driver=${driverId}` : ""}`} className="px-2 text-lg" aria-label="Próximo dia">
            ›
          </Link>
          <span>
            · {doneCount}/{tasks.length} concluídas
          </span>
          {!released && tasks.length ? <Badge tone="amber">rota ainda não liberada</Badge> : null}
        </div>
        {full ? (
          <form className="mt-2 text-sm" method="get">
            <input type="hidden" name="date" value={date} />
            <label>
              Entregador:{" "}
              <select name="driver" defaultValue={driverId} className="rounded border px-2 py-1 dark:bg-stone-900">
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>{" "}
            <button className="underline">ver</button>
          </form>
        ) : null}
      </header>
      <ol className="space-y-3">
        {tasks.map((t, i) => {
          const a = (t.address ?? {}) as { street?: string; number?: string; complement?: string; district?: string; city?: string; lat?: number | null; lng?: number | null };
          const addr = a.street ? `${a.street}, ${a.number ?? "s/n"}${a.complement ? ` ${a.complement}` : ""} — ${a.district ?? ""}, ${a.city ?? ""}` : null;
          const maps = a.lat != null && a.lng != null ? `https://www.google.com/maps/dir/?api=1&destination=${a.lat},${a.lng}` : addr ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}` : null;
          const phone = (t.contactPhone ?? "").replace(/\D/g, "");
          const active = t.status === "planned" || t.status === "in_progress";
          return (
            <li key={t.id} className={`rounded-2xl border bg-white p-4 shadow-sm dark:bg-stone-900 ${active ? "border-stone-200 dark:border-stone-700" : "border-green-300 opacity-75"}`}>
              <div className="mb-1 flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-full bg-brand-700 text-sm font-bold text-white">{i + 1}</span>
                <Badge tone="amber">{TASK_KIND_LABEL[t.kind as TaskKind] ?? t.kind}</Badge>
                {t.windowStart ? (
                  <span className="text-sm font-semibold tabular">
                    {t.windowStart.slice(0, 5)}
                    {t.windowEnd ? `–${t.windowEnd.slice(0, 5)}` : ""}
                  </span>
                ) : null}
                {!active ? <Badge tone={t.status === "done" ? "green" : "red"}>{TASK_STATUS_LABEL[t.status as TaskStatus]}</Badge> : null}
              </div>
              <div className="text-lg font-semibold">{t.customerName ?? t.title}</div>
              {t.orderNumber ? <div className="text-sm text-stone-500">Pedido #{t.orderNumber}</div> : null}
              <div className="mt-1 text-sm">{addr ?? <Badge tone="red">endereço pendente — fale com a logística</Badge>}</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {maps ? (
                  <a href={maps} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-full bg-stone-800 px-4 text-sm font-semibold text-white dark:bg-stone-100 dark:text-stone-900">
                    Abrir no mapa
                  </a>
                ) : null}
                {phone ? (
                  <a href={`tel:${phone}`} className="inline-flex min-h-11 items-center rounded-full border border-stone-300 px-4 text-sm font-semibold dark:border-stone-600">
                    Ligar {t.contactName ? `(${t.contactName})` : ""}
                  </a>
                ) : null}
              </div>
              {t.items.length ? (
                <div className="mt-3 text-sm">
                  <strong>Levar:</strong>
                  <ul className="list-inside list-disc">
                    {t.items.map((it, k) => (
                      <li key={k}>
                        {it.quantity} × {it.brand} {it.liters} L ({MOD[it.modality] ?? it.modality})
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {t.equipment.length ? (
                <div className="mt-2 text-sm">
                  <strong>Equipamentos:</strong> {t.equipment.map((e) => `${e.code} ${e.name}`).join(", ")}
                </div>
              ) : null}
              {t.toCollect.some((c) => c.pending > 0 || c.emptiesDue > 0) ? (
                <div className="mt-2 text-sm">
                  <strong>Recolher/conferir:</strong> {t.toCollect.map((c) => `${c.pending} barril(is) ${c.liters} L em consignação${c.emptiesDue > 0 ? `, ${c.emptiesDue} vazio(s)` : ""}`).join("; ")}
                </div>
              ) : null}
              {t.deliveryNotes ? <div className="mt-2 rounded bg-amber-50 p-2 text-sm dark:bg-amber-950/40">{t.deliveryNotes}</div> : null}
              {t.resultNotes ? <div className="mt-2 text-sm italic">{t.resultNotes}</div> : null}
              {active ? (
                <div className="mt-3">
                  <CompleteTask id={t.id} visit={t.kind === "visit"} />
                </div>
              ) : null}
            </li>
          );
        })}
        {!tasks.length ? <li className="text-stone-500">Nenhuma tarefa para este dia.</li> : null}
      </ol>
    </div>
  );
}
