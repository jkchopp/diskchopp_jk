import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { resolvePrice, type CustomerKind, type CustomerPriceRule, type ManualPrice, type Modality, type PriceResult } from "@/domain/pricing";
import { audit } from "../audit";
import { can, requireAny, requirePerm, type Ctx } from "../context";
import { withUser, type Tx } from "../db/client";
import { customerPrices, productVariants, products, variantPriceHistory } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { parseInput, zText } from "./common";

export async function listProducts(ctx: Ctx, opts: { includeInactive?: boolean } = {}) {
  requireAny(ctx, ["products.view", "orders.create", "orders.edit", "customers.prices", "stock.view"]);
  const showCost = can(ctx, "orders.view_costs") || can(ctx, "products.edit");
  return withUser(ctx.user.id, async (tx) => {
    const prods = await tx.select().from(products).orderBy(asc(products.brand), asc(products.name));
    const vars = await tx.select().from(productVariants).orderBy(asc(productVariants.liters));
    return prods
      .filter((p) => opts.includeInactive || p.status === "active")
      .map((p) => ({
        ...p,
        variants: vars
          .filter((v) => v.productId === p.id && (opts.includeInactive || v.status === "active"))
          // Custo só para quem pode vê-lo (a API remove a coluna; o banco não restringe colunas).
          .map((v) => (showCost ? v : { ...v, costPerLiterE4: null as unknown as number })),
      }));
  });
}

const e4 = z.number().int().min(0).max(100_000_000);

const productSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  beerType: zText(40).min(2, "Informe o tipo"),
  brand: zText(80).min(1, "Informe a marca"),
  name: zText(120).min(1, "Informe o nome comercial"),
  status: z.enum(["active", "inactive"]),
  variants: z
    .array(
      z.object({
        id: z.string().uuid().optional().nullable(),
        liters: z.number().int().min(1, "Litragem inválida").max(200),
        costPerLiterE4: e4,
        priceFixedE4: e4.nullable(),
        priceEventE4: e4.nullable(),
        status: z.enum(["active", "inactive"]),
      }),
    )
    .min(1, "Cadastre ao menos uma litragem"),
  reason: zText(300).optional().nullable(),
});

export async function saveProduct(ctx: Ctx, input: unknown) {
  requirePerm(ctx, "products.edit");
  const d = parseInput(productSchema, input);
  const liters = d.variants.map((v) => v.liters);
  if (new Set(liters).size !== liters.length) throw new ValidationError("Litragem repetida no produto.", { variants: "Litragens duplicadas" });
  return withUser(ctx.user.id, async (tx) => {
    let productId = d.id ?? null;
    if (productId) {
      await tx.update(products).set({ beerType: d.beerType, brand: d.brand, name: d.name, status: d.status, updatedAt: new Date() }).where(eq(products.id, productId));
    } else {
      const [p] = await tx.insert(products).values({ beerType: d.beerType, brand: d.brand, name: d.name, status: d.status }).returning({ id: products.id });
      productId = p.id;
    }
    for (const v of d.variants) {
      if (v.id) {
        const [before] = await tx.select().from(productVariants).where(eq(productVariants.id, v.id)).for("update");
        if (!before) throw new NotFoundError("Variante não encontrada");
        const priceChanged =
          before.costPerLiterE4 !== v.costPerLiterE4 || before.priceFixedE4 !== v.priceFixedE4 || before.priceEventE4 !== v.priceEventE4;
        const version = priceChanged ? before.version + 1 : before.version;
        await tx.update(productVariants).set({ ...v, id: undefined, version, updatedAt: new Date() }).where(eq(productVariants.id, v.id));
        if (priceChanged) {
          await tx.insert(variantPriceHistory).values({ variantId: v.id, version, costPerLiterE4: v.costPerLiterE4, priceFixedE4: v.priceFixedE4, priceEventE4: v.priceEventE4, changedBy: ctx.user.id, reason: d.reason ?? null });
          await audit(tx, ctx, {
            action: "price.variant_change",
            entity: "product_variants",
            entityId: v.id,
            reason: d.reason ?? null,
            data: { before: { cost: before.costPerLiterE4, fixed: before.priceFixedE4, event: before.priceEventE4 }, after: { cost: v.costPerLiterE4, fixed: v.priceFixedE4, event: v.priceEventE4 } },
          });
        }
      } else {
        const [nv] = await tx.insert(productVariants).values({ ...v, id: undefined, productId }).returning({ id: productVariants.id });
        await tx.insert(variantPriceHistory).values({ variantId: nv.id, version: 1, costPerLiterE4: v.costPerLiterE4, priceFixedE4: v.priceFixedE4, priceEventE4: v.priceEventE4, changedBy: ctx.user.id, reason: "Cadastro" });
      }
    }
    await audit(tx, ctx, { action: d.id ? "product.update" : "product.create", entity: "products", entityId: productId });
    return productId;
  });
}

export async function variantHistory(ctx: Ctx, variantId: string) {
  requirePerm(ctx, "products.view");
  return withUser(ctx.user.id, (tx) =>
    tx.select().from(variantPriceHistory).where(eq(variantPriceHistory.variantId, variantId)).orderBy(desc(variantPriceHistory.changedAt)),
  );
}

// ─── Motor de preços (acesso a dados) ───

export async function loadCustomerRules(tx: Tx, customerId: string, productIds: string[]): Promise<Map<string, CustomerPriceRule[]>> {
  const map = new Map<string, CustomerPriceRule[]>();
  if (productIds.length === 0) return map;
  const rows = await tx
    .select()
    .from(customerPrices)
    .where(and(eq(customerPrices.customerId, customerId), inArray(customerPrices.productId, productIds), isNull(customerPrices.validTo)));
  for (const r of rows) {
    const list = map.get(r.productId) ?? [];
    list.push({ id: r.id, variantId: r.kind === "variant" ? r.variantId : null, liters: [r.liters], priceE4: r.priceE4, version: 1 });
    map.set(r.productId, list);
  }
  return map;
}

export interface QuoteRequest {
  variantId: string;
  modality: Modality;
  manual?: ManualPrice | null;
}

export async function quotePrices(tx: Tx, customerId: string, customerKind: CustomerKind, reqs: QuoteRequest[]) {
  const variantIds = [...new Set(reqs.map((r) => r.variantId))];
  const vars = variantIds.length ? await tx.select().from(productVariants).where(inArray(productVariants.id, variantIds)) : [];
  const rules = await loadCustomerRules(tx, customerId, [...new Set(vars.map((v) => v.productId))]);
  return reqs.map((r) => {
    const v = vars.find((x) => x.id === r.variantId);
    if (!v) throw new ValidationError("Produto/litragem não encontrado");
    const result: PriceResult = resolvePrice({
      customerKind,
      modality: r.modality,
      manual: r.manual ?? null,
      customerRules: rules.get(v.productId) ?? [],
      variant: { variantId: v.id, liters: v.liters, costPerLiterE4: v.costPerLiterE4, priceFixedE4: v.priceFixedE4, priceEventE4: v.priceEventE4, version: v.version },
    });
    return { variant: v, result };
  });
}

/** Cotação para a tela do pedido (sem efeitos). */
export async function quoteForForm(ctx: Ctx, customerId: string, customerKind: CustomerKind, reqs: QuoteRequest[]) {
  return withUser(ctx.user.id, (tx) => quotePrices(tx, customerId, customerKind, reqs));
}
