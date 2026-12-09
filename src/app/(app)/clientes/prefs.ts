import "server-only";
import { WEEKDAYS_PT } from "@/domain/dates";
import type { Ctx } from "@/server/context";
import { withUser } from "@/server/db/client";
import { loadSettings } from "@/server/services/common";

/** Rotina comercial de pontos fixos (Configurações): contato ter/qui, corte qui, rota sex. */
export async function loadCrmPrefs(ctx: Ctx) {
  const s = await withUser(ctx.user.id, (tx) => loadSettings(tx));
  const p = s.crmPrefs as unknown as { contactWeekdays?: number[]; orderCutoffWeekday?: number; orderCutoffTime?: string; routeWeekday?: number };
  return {
    contactDays: (p.contactWeekdays ?? [2, 4]).map((d) => WEEKDAYS_PT[d].toLowerCase()).join(" e "),
    cutoff: `${WEEKDAYS_PT[p.orderCutoffWeekday ?? 4].toLowerCase()} ${p.orderCutoffTime ?? ""}`.trim(),
    routeDay: WEEKDAYS_PT[p.routeWeekday ?? 5].toLowerCase(),
  };
}
