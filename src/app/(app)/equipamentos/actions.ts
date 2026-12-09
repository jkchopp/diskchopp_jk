"use server";

import { zonedToInstant } from "@/domain/dates";
import { parseCents } from "@/domain/money";
import { ValidationError, type ActionResult } from "@/server/errors";
import { checkAvailability, moveEquipment, saveEquipment } from "@/server/services/equipment";
import { fd, run } from "../../_lib/action";

type Prev = ActionResult<unknown> | null;
const R = ["/equipamentos", "/clientes", "/dashboard"];

export async function saveEquipmentAction(_: Prev, form: FormData) {
  const f = fd(form);
  const w = f.str("weightKg").replace(",", ".");
  return run(
    (ctx) =>
      saveEquipment(ctx, {
        id: f.opt("id"),
        name: f.str("name"),
        category: f.str("category"),
        code: f.str("code"),
        assetTag: f.str("assetTag"),
        internalValueCents: parseCents(f.str("internalValue")) ?? 0,
        serialNumber: f.str("serialNumber"),
        taps: f.int("taps") ?? 0,
        weightKg: w ? Number(w) : null,
        specs: f.str("specs"),
        condition: f.str("condition") || "bom",
      }),
    { revalidate: R, message: "Equipamento salvo." },
  );
}

export async function moveEquipmentAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run(
    (ctx) =>
      moveEquipment(ctx, {
        equipmentId: f.str("equipmentId"),
        kind: f.str("kind"),
        customerId: f.opt("customerId"),
        location: f.str("location"),
        responsibleUserId: f.opt("responsibleUserId"),
        expectedReturnDate: f.opt("expectedReturnDate"),
        notes: f.str("notes"),
      }),
    { revalidate: R, message: "Movimentação registrada." },
  );
}

export async function availabilityCheckAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run(async (ctx) => {
    // datetime-local chega sem fuso: interpretar no horário de Brasília.
    const local = (v: string) => {
      const [d, t] = v.split("T");
      return d ? zonedToInstant(d, (t ?? "00:00").slice(0, 5)) : new Date(NaN);
    };
    const start = local(f.str("start"));
    const endS = f.str("end");
    const end = endS ? local(endS) : null;
    if (Number.isNaN(start.getTime()) || (end && Number.isNaN(end.getTime()))) throw new ValidationError("Período inválido.", { start: "Data inválida" });
    if (end && end <= start) throw new ValidationError("O fim deve ser após o início.", { end: "Fim antes do início" });
    const r = await checkAvailability(ctx, f.str("equipmentId"), start, end);
    return r;
  });
}
