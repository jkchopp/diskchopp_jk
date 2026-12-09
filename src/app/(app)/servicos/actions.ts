"use server";

import { parseCents } from "@/domain/money";
import type { ActionResult } from "@/server/errors";
import { saveService, updateExecution } from "@/server/services/tech-services";
import { fd, run } from "../../_lib/action";

type Prev = ActionResult<unknown> | null;
const R = ["/servicos", "/agenda", "/pedidos"];

export async function saveServiceAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run(
    (ctx) =>
      saveService(ctx, {
        id: f.opt("id"),
        name: f.str("name"),
        description: f.str("description"),
        category: f.str("category"),
        priceCents: parseCents(f.str("price")) ?? 0,
        status: f.str("status") || "active",
        checklist: f
          .str("checklist")
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    { revalidate: R, message: "Serviço salvo." },
  );
}

export async function updateExecutionAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => updateExecution(ctx, { id: f.str("id"), status: f.str("status"), executionNotes: f.str("executionNotes") }), { revalidate: R, message: "Execução atualizada." });
}
