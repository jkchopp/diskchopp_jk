import type { Metadata } from "next";
import Link from "next/link";
import { addDays, formatDateBR, isISODate, todayISO, toZonedTime } from "@/domain/dates";
import { ROUTE_STATUS_LABEL, TASK_KIND_LABEL, type TaskKind } from "@/domain/labels";
import { ActionForm, ConfirmAction, SelectField, SubmitButton, TextField } from "@/components/forms";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { getRoute, listDrivers } from "@/server/services/agenda";
import { optimizeRouteAction, reassignAction, routeStatusAction } from "../actions";
import { FixAddress, RouteEditor } from "../forms";

export const metadata: Metadata = { title: "Rotas" };

export default async function RoutesPage({ searchParams }: { searchParams: Promise<{ date?: string; driver?: string }> }) {
  const ctx = await requirePageCtx("agenda.view");
  const sp = await searchParams;
  const date = sp.date && isISODate(sp.date) ? sp.date : todayISO();
  const drivers = await listDrivers(ctx);
  const driverList = drivers.filter((d) => d.roleKey === "logistics" || d.id === sp.driver);
  const selected = drivers.find((d) => d.id === sp.driver) ?? driverList[0] ?? drivers[0];
  const r = selected ? await getRoute(ctx, date, selected.id) : null;
  const canEdit = can(ctx, "agenda.edit");
  const status = (r?.route?.status ?? "planned") as keyof typeof ROUTE_STATUS_LABEL;
  return (
    <>
      <PageHeader
        title="Rotas"
        subtitle="Cálculo próprio: respeita janelas obrigatórias, depois proximidade (distância em linha reta × 1,3). Sem dependência de API externa; endereços sem coordenadas ficam pendentes."
      />
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <Link href={`/agenda/rotas?date=${addDays(date, -1)}&driver=${selected?.id ?? ""}`} aria-label="Dia anterior" className="grid size-11 place-items-center rounded-full border border-stone-200 text-lg dark:border-white/10">
          ‹
        </Link>
        <strong>{formatDateBR(date)}</strong>
        <Link href={`/agenda/rotas?date=${addDays(date, 1)}&driver=${selected?.id ?? ""}`} aria-label="Próximo dia" className="grid size-11 place-items-center rounded-full border border-stone-200 text-lg dark:border-white/10">
          ›
        </Link>
        <span className="mx-1 hidden sm:inline" aria-hidden>
          |
        </span>
        {driverList.map((d) => (
          <Link key={d.id} href={`/agenda/rotas?date=${date}&driver=${d.id}`} aria-current={d.id === selected?.id ? "page" : undefined} className={d.id === selected?.id ? "btn-brand inline-flex min-h-11 items-center rounded-full px-4 font-semibold" : "inline-flex min-h-11 items-center rounded-full border border-stone-200 px-4 dark:border-white/10"}>
            {d.name}
          </Link>
        ))}
      </div>
      {!r || !selected ? (
        <p>Nenhum entregador cadastrado.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card
            title={
              <span>
                Rota de {selected.name} · <Badge tone={status === "released" ? "blue" : status === "executed" ? "green" : "neutral"}>{ROUTE_STATUS_LABEL[status]}</Badge>
              </span>
            }
            className="lg:col-span-2"
          >
            <p className="mb-2 text-sm text-stone-600 dark:text-stone-400">
              Saída: {r.startAddress || "depósito"} · {r.route?.startTime?.slice(0, 5) ?? ""} · {r.totalKm.toFixed(1).replace(".", ",")} km estimados
            </p>
            {r.conflicts.length ? <Alert tone="red">Conflitos de janela: {r.conflicts.length} parada(s) com chegada após o fim da janela.</Alert> : null}
            {r.pendingAddress.length ? <Alert tone="yellow">{r.pendingAddress.length} parada(s) sem endereço/coordenadas completos ficam no fim da rota até a correção.</Alert> : null}
            <RouteEditor
              date={date}
              driverId={selected.id}
              editable={canEdit && status !== "executed"}
              stops={r.stops.map((s) => ({
                id: s.id,
                label: `${TASK_KIND_LABEL[s.kind as TaskKind] ?? s.kind} · ${s.customerName ?? s.title}`,
                detail: [
                  s.windowStart ? `janela ${s.windowStart.slice(0, 5)}–${s.windowEnd?.slice(0, 5) ?? ""}` : null,
                  s.eta ? `chegada ${toZonedTime(new Date(s.eta.arrival))}` : null,
                  s.eta?.waitMinutes ? `espera ${s.eta.waitMinutes} min` : null,
                  s.eta?.lateMinutes ? `ATRASO ${s.eta.lateMinutes} min` : null,
                  s.eta ? `${s.eta.distanceKm.toFixed(1).replace(".", ",")} km` : "endereço pendente",
                ]
                  .filter(Boolean)
                  .join(" · "),
                locked: s.locked,
                conflict: r.conflicts.includes(s.id),
                pending: r.pendingAddress.includes(s.id),
              }))}
            />
            {!r.stops.length ? <p className="text-sm text-stone-500">Sem paradas planejadas para este entregador.</p> : null}
            {r.executed.length ? (
              <div className="mt-3 text-sm">
                <strong>Executadas:</strong> {r.executed.map((e) => `${e.title} (${e.status === "done" ? "ok" : "ocorrência"})`).join("; ")}
              </div>
            ) : null}
          </Card>
          {canEdit ? (
            <div className="space-y-4">
              <Card title="Calcular">
                <ActionForm action={optimizeRouteAction}>
                  <input type="hidden" name="date" value={date} />
                  <input type="hidden" name="driverId" value={selected.id} />
                  <TextField label="Horário de saída" name="startTime" type="time" defaultValue={r.route?.startTime?.slice(0, 5)} />
                  <SubmitButton pendingLabel="Calculando…">Calcular rota</SubmitButton>
                </ActionForm>
                <div className="mt-3 flex flex-wrap gap-2">
                  {status === "planned" ? <ConfirmAction action={routeStatusAction} variant="primary" label="Liberar para o entregador" title="Liberar rota" hidden={{ date, driverId: selected.id, status: "released" }} /> : null}
                  {status === "released" ? <ConfirmAction action={routeStatusAction} variant="secondary" label="Marcar executada" title="Rota executada" hidden={{ date, driverId: selected.id, status: "executed" }} /> : null}
                  {status === "released" ? <ConfirmAction action={routeStatusAction} variant="ghost" label="Voltar a planejada" title="Reabrir planejamento" hidden={{ date, driverId: selected.id, status: "planned" }} /> : null}
                </div>
              </Card>
              {r.stops.length ? (
                <Card title="Dividir rota">
                  <ActionForm action={reassignAction}>
                    <fieldset className="space-y-1 text-sm">
                      <legend className="mb-1 font-medium">Paradas a transferir</legend>
                      {r.stops.map((s) => (
                        <label key={s.id} className="flex items-center gap-2">
                          <input type="checkbox" name="taskIds" value={s.id} /> {s.customerName ?? s.title}
                        </label>
                      ))}
                    </fieldset>
                    <SelectField label="Para" name="toDriverId" options={drivers.filter((d) => d.id !== selected.id).map((d) => ({ value: d.id, label: d.name }))} />
                    <SubmitButton variant="secondary">Transferir</SubmitButton>
                  </ActionForm>
                </Card>
              ) : null}
              {r.pendingAddress.length ? (
                <Card title="Endereços pendentes">
                  <ul className="space-y-2 text-sm">
                    {r.stops
                      .filter((s) => r.pendingAddress.includes(s.id))
                      .map((s) => (
                        <li key={s.id} className="flex items-center justify-between gap-2">
                          <span>{s.customerName ?? s.title}</span>
                          <FixAddress id={s.id} address={(s.address ?? {}) as Record<string, never>} />
                        </li>
                      ))}
                  </ul>
                </Card>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </>
  );
}
