import "server-only";
import { can, type Ctx } from "@/server/context";
import { orderFormOptions } from "@/server/services/orders";
import type { FormOptions } from "./order-form";

export async function buildFormOptions(ctx: Ctx): Promise<FormOptions> {
  const o = await orderFormOptions(ctx);
  return {
    ...o,
    services: o.services.map((s) => ({ id: s.id, name: s.name, category: s.category, priceCents: s.priceCents })),
    canViewCosts: can(ctx, "orders.view_costs"),
    canManualPrice: can(ctx, "pricing.manual"),
    canBelowMargin: can(ctx, "pricing.below_margin"),
    cnpjPerms: { lookup: can(ctx, "customers.registry_lookup"), paid: can(ctx, "customers.registry_paid"), updateExisting: can(ctx, "customers.edit") },
  };
}
