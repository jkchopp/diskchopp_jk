import type { Metadata } from "next";
import Link from "next/link";
import { formatDateTimeBR } from "@/domain/dates";
import { barrelCentsFromPerLiter, e4ToInput, formatBRL, formatPerLiter } from "@/domain/money";
import { bpsToPercentLabel } from "@/domain/money";
import { computeMargin } from "@/domain/pricing";
import { Badge, Card, PageHeader, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { listProducts, variantHistory } from "@/server/services/products";
import { ProductForm } from "./product-form";

export const metadata: Metadata = { title: "Produtos" };

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ inativos?: string; hist?: string }> }) {
  const ctx = await requirePageCtx("products.view");
  const sp = await searchParams;
  const list = await listProducts(ctx, { includeInactive: sp.inativos === "1" });
  const showCost = can(ctx, "orders.view_costs") || can(ctx, "products.edit");
  const canEdit = can(ctx, "products.edit");
  const hist = sp.hist && /^[0-9a-f-]{36}$/i.test(sp.hist) ? await variantHistory(ctx, sp.hist) : null;
  const margin = (price: number | null, cost: number, liters: number) => {
    if (price === null || !showCost) return null;
    const m = computeMargin(barrelCentsFromPerLiter(price, liters), barrelCentsFromPerLiter(cost, liters));
    return m.marginBps;
  };
  return (
    <>
      <PageHeader
        title="Produtos"
        subtitle="Chopp por marca e litragem. Preços padrão por litro (ponto fixo e evento); o barril é calculado e arredondado em centavos."
        actions={
          <Link href={sp.inativos === "1" ? "/produtos" : "/produtos?inativos=1"} className="text-sm underline">
            {sp.inativos === "1" ? "Ocultar inativos" : "Mostrar inativos"}
          </Link>
        }
      />
      {canEdit ? (
        <details className="mb-4 rounded-2xl border border-stone-200 bg-white p-4 dark:border-white/[0.06] dark:bg-stone-900">
          <summary className="cursor-pointer font-semibold">Novo produto</summary>
          <div className="mt-3">
            <ProductForm />
          </div>
        </details>
      ) : null}
      <div className="space-y-4">
        {list.map((p) => (
          <Card
            key={p.id}
            title={
              <span>
                {p.brand} · {p.name} <span className="text-sm font-normal text-stone-500">({p.beerType})</span> {p.status !== "active" ? <Badge tone="red">Inativo</Badge> : null}
              </span>
            }
          >
            <Table head={["Litragem", ...(showCost ? ["Custo/L"] : []), "Ponto fixo/L", "Barril ponto fixo", "Evento/L", "Barril evento", ...(showCost ? ["Margem fixo / evento"] : []), "Versão", ""]} empty={!p.variants.length}>
              {p.variants.map((v) => {
                const mf = margin(v.priceFixedE4, v.costPerLiterE4, v.liters);
                const me = margin(v.priceEventE4, v.costPerLiterE4, v.liters);
                return (
                  <tr key={v.id}>
                    <Td>
                      {v.liters} L {v.status !== "active" ? <Badge tone="red">inativa</Badge> : null}
                    </Td>
                    {showCost ? <Td num>{formatPerLiter(v.costPerLiterE4)}</Td> : null}
                    <Td num>{formatPerLiter(v.priceFixedE4)}</Td>
                    <Td num>{v.priceFixedE4 === null ? "—" : formatBRL(barrelCentsFromPerLiter(v.priceFixedE4, v.liters))}</Td>
                    <Td num>{formatPerLiter(v.priceEventE4)}</Td>
                    <Td num>{v.priceEventE4 === null ? "—" : formatBRL(barrelCentsFromPerLiter(v.priceEventE4, v.liters))}</Td>
                    {showCost ? (
                      <Td num>
                        {bpsToPercentLabel(mf)} / {bpsToPercentLabel(me)}
                      </Td>
                    ) : null}
                    <Td num>v{v.version}</Td>
                    <Td>
                      <Link href={`/produtos?hist=${v.id}${sp.inativos === "1" ? "&inativos=1" : ""}#h-${v.id}`} className="text-sm underline">
                        Histórico
                      </Link>
                    </Td>
                  </tr>
                );
              })}
            </Table>
            {hist && p.variants.some((v) => v.id === sp.hist) ? (
              <div id={`h-${sp.hist}`} className="mt-3">
                <h3 className="mb-1 text-sm font-semibold">Histórico de versões</h3>
                <Table head={["Versão", "Quando", ...(showCost ? ["Custo/L"] : []), "Ponto fixo/L", "Evento/L", "Motivo"]}>
                  {hist.map((h) => (
                    <tr key={h.id}>
                      <Td num>v{h.version}</Td>
                      <Td>{formatDateTimeBR(h.changedAt)}</Td>
                      {showCost ? <Td num>{formatPerLiter(h.costPerLiterE4)}</Td> : null}
                      <Td num>{formatPerLiter(h.priceFixedE4)}</Td>
                      <Td num>{formatPerLiter(h.priceEventE4)}</Td>
                      <Td>{h.reason}</Td>
                    </tr>
                  ))}
                </Table>
              </div>
            ) : null}
            {canEdit ? (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-medium">Editar</summary>
                <div className="mt-3">
                  <ProductForm
                    initial={{
                      id: p.id,
                      beerType: p.beerType,
                      brand: p.brand,
                      name: p.name,
                      status: p.status,
                      variants: p.variants.map((v) => ({ id: v.id, liters: String(v.liters), cost: e4ToInput(v.costPerLiterE4), fixed: e4ToInput(v.priceFixedE4), event: e4ToInput(v.priceEventE4), status: v.status })),
                    }}
                  />
                </div>
              </details>
            ) : null}
          </Card>
        ))}
      </div>
    </>
  );
}
