"use server";

import { isISODate } from "@/domain/dates";
import { ValidationError, type ActionResult } from "@/server/errors";
import { cancelTask, completeTask, fixStopAddress, optimizeRoute, reassignStops, reorderRoute, saveTask, setRouteStatus } from "@/server/services/agenda";
import { fd, run } from "../../_lib/action";

type Prev = ActionResult<unknown> | null;
const R = ["/agenda", "/dashboard", "/clientes"];

function dateOf(f: ReturnType<typeof fd>) {
  const d = f.str("date");
  if (!isISODate(d)) throw new ValidationError("Data inválida.");
  return d;
}
const num = (s: string) => (s ? Number(s.replace(",", ".")) : null);

export async function saveTaskAction(_: Prev, form: FormData) {
  const f = fd(form);
  const street = f.str("street");
  return run(
    (ctx) =>
      saveTask(ctx, {
        id: f.opt("id"),
        kind: f.str("kind"),
        title: f.str("title"),
        customerId: f.opt("customerId"),
        assignedTo: f.opt("assignedTo"),
        scheduledDate: f.str("scheduledDate"),
        windowStart: f.opt("windowStart"),
        windowEnd: f.opt("windowEnd"),
        durationMin: f.int("durationMin") ?? 20,
        priority: f.int("priority") ?? 0,
        notes: f.str("notes"),
        address: street ? { street, number: f.str("number"), district: f.str("district"), city: f.str("city"), state: f.str("state").toUpperCase(), lat: num(f.str("lat")), lng: num(f.str("lng")) } : null,
      }),
    { revalidate: R, message: "Tarefa salva." },
  );
}

export async function cancelTaskAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => cancelTask(ctx, f.str("id"), f.str("reason")), { revalidate: R, message: "Tarefa cancelada." });
}

export async function completeTaskAction(_: Prev, form: FormData) {
  const f = fd(form);
  const hasVisit = f.str("visitDelivered") || f.str("visitCollected") || f.str("visitLeft");
  return run(
    (ctx) =>
      completeTask(ctx, {
        id: f.str("id"),
        outcome: f.str("outcome") === "failed" ? "failed" : "done",
        notes: f.str("notes"),
        visit: hasVisit ? { delivered: f.str("visitDelivered"), collected: f.str("visitCollected"), left: f.str("visitLeft") } : null,
      }),
    { revalidate: R, message: "Registro salvo." },
  );
}

export async function optimizeRouteAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => optimizeRoute(ctx, dateOf(f), f.str("driverId"), f.opt("startTime") ?? undefined), { revalidate: R, message: "Rota calculada: janelas obrigatórias primeiro, depois proximidade." });
}

export async function reorderRouteAction(_: Prev, form: FormData) {
  const f = fd(form);
  const ids = f.json<string[]>("order") ?? [];
  const locked = f.json<string[]>("locked") ?? [];
  return run((ctx) => reorderRoute(ctx, dateOf(f), f.str("driverId"), ids, locked), { revalidate: R, message: "Ordem salva." });
}

export async function reassignAction(_: Prev, form: FormData) {
  const f = fd(form);
  const ids = f.all("taskIds");
  return run(
    (ctx) => {
      if (!ids.length) throw new ValidationError("Selecione ao menos uma parada.");
      return reassignStops(ctx, ids, f.str("toDriverId"));
    },
    { revalidate: R, message: "Paradas transferidas. Recalcule as duas rotas." },
  );
}

export async function routeStatusAction(_: Prev, form: FormData) {
  const f = fd(form);
  const s = f.str("status");
  return run((ctx) => setRouteStatus(ctx, dateOf(f), f.str("driverId"), s === "released" ? "released" : s === "executed" ? "executed" : "planned"), { revalidate: R, message: "Status da rota atualizado." });
}

export async function fixAddressAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run(
    (ctx) => {
      const lat = num(f.str("lat"));
      const lng = num(f.str("lng"));
      if (lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new ValidationError("Informe latitude e longitude válidas.", { lat: "Inválida" });
      return fixStopAddress(ctx, f.str("id"), { street: f.str("street"), number: f.str("number"), district: f.str("district"), city: f.str("city"), state: f.str("state").toUpperCase(), lat, lng });
    },
    { revalidate: R, message: "Endereço corrigido. Recalcule a rota." },
  );
}
