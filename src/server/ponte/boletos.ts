import "server-only";
import { asc, eq } from "drizzle-orm";
import { can, type Ctx } from "../context";
import { withUser } from "../db/client";
import { ponteBoleto } from "../db/schema";

/** Boletos emitidos em outro sistema (JK GESTÃO) para este pedido. */
export async function orderPonteBoletos(ctx: Ctx, orderId: string) {
  if (!can(ctx, "orders.view") && !can(ctx, "finance.view")) return [];
  return withUser(ctx.user.id, (tx) =>
    tx
      .select()
      .from(ponteBoleto)
      .where(eq(ponteBoleto.orderId, orderId))
      .orderBy(asc(ponteBoleto.parcela), asc(ponteBoleto.vencimento), asc(ponteBoleto.criadoEm)),
  );
}
