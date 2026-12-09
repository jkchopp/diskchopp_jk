"use server";

import { parseE4 } from "@/domain/money";
import type { ActionResult } from "@/server/errors";
import { saveProduct } from "@/server/services/products";
import { fd, run } from "../../_lib/action";

type Prev = ActionResult<unknown> | null;

export async function saveProductAction(_: Prev, form: FormData) {
  const f = fd(form);
  type V = { id?: string; liters: string; cost: string; fixed: string; event: string; status: string };
  const variants = (f.json<V[]>("variants") ?? []).map((v) => ({
    id: v.id || null,
    liters: Number(v.liters),
    costPerLiterE4: parseE4(v.cost) ?? 0,
    priceFixedE4: parseE4(v.fixed),
    priceEventE4: parseE4(v.event),
    status: v.status === "inactive" ? "inactive" : "active",
  }));
  return run((ctx) => saveProduct(ctx, { id: f.opt("id"), beerType: f.str("beerType"), brand: f.str("brand"), name: f.str("name"), status: f.str("status") || "active", variants, reason: f.str("reason") }), {
    revalidate: ["/produtos", "/pedidos"],
    message: "Produto salvo. Alterações de preço geram nova versão; pedidos confirmados mantêm a fotografia.",
  });
}
