"use server";

import { redirect } from "next/navigation";
import { zonedToInstant } from "@/domain/dates";
import type { ActionResult } from "@/server/errors";
import { approveCount, cancelCount, manualMovement, openCount, recordCountLines, submitCount } from "@/server/services/stock";
import { fd, run } from "../../_lib/action";

type Prev = ActionResult<unknown> | null;
const R = ["/estoque", "/dashboard"];

export async function manualMovementAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => manualMovement(ctx, { variantId: f.str("variantId"), kind: f.str("kind"), quantity: f.int("quantity") ?? 0, reason: f.str("reason"), idempotencyKey: f.opt("idempotencyKey") }), {
    revalidate: R,
    message: "Movimentação registrada no livro de estoque.",
  });
}

export async function openCountAction(_: Prev, form: FormData) {
  const f = fd(form);
  const v = f.str("cutoffAt");
  const [d, t] = v.split("T");
  const res = await run((ctx) => openCount(ctx, { cutoffAt: v ? zonedToInstant(d, (t ?? "00:00").slice(0, 5)).toISOString() : null, notes: f.str("notes") }), { revalidate: R });
  if (res.ok) redirect(`/estoque/contagens/${res.data}`);
  return res;
}

export async function recordCountAction(_: Prev, form: FormData) {
  const f = fd(form);
  const countId = f.str("countId");
  const ids = f.all("lineId");
  const lines = ids.map((id) => {
    const raw = f.str(`qty_${id}`);
    return { id, countedQty: raw === "" ? null : Number(raw), justification: f.str(`just_${id}`) };
  });
  const res = await run((ctx) => recordCountLines(ctx, countId, lines), { revalidate: R, message: "Contagem salva." });
  if (res.ok && f.str("intent") === "submit") {
    return run((ctx) => submitCount(ctx, countId), { revalidate: R, message: "Contagem enviada para revisão." });
  }
  return res;
}

export async function approveCountAction(_: Prev, form: FormData) {
  return run(
    async (ctx) => {
      const r = await approveCount(ctx, fd(form).str("countId"));
      return r;
    },
    { revalidate: R, message: "Contagem aprovada. Ajustes lançados no livro de estoque." },
  );
}

export async function cancelCountAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => cancelCount(ctx, f.str("countId"), f.str("reason")), { revalidate: R, message: "Contagem cancelada." });
}
