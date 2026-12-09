import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { getOrder, getOrderInput } from "@/server/services/orders";
import { OrderForm, type OrderState } from "../../order-form";
import { buildFormOptions } from "../../form-options";

export const metadata: Metadata = { title: "Editar pedido" };

export default async function EditOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePageCtx("orders.edit");
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const input = await getOrderInput(ctx, id).catch(() => null);
  if (!input) notFound();
  if (input.status === "cancelled" || input.status === "closed") redirect(`/pedidos/${id}`);
  const [options, detail] = await Promise.all([buildFormOptions(ctx), getOrder(ctx, id)]);
  const locked = input.status === "dispatched" || input.status === "delivered" ? "items" : "none";
  return (
    <>
      <PageHeader title={`Editar pedido #${input.number}`} subtitle={input.status === "draft" ? "Rascunho" : "Alterações após a confirmação recalculam reservas e cobranças pela diferença e ficam auditadas."} />
      <OrderForm
        locked={locked}
        options={options}
        initialCustomer={detail.customer ? { ...detail.customer, document: detail.customer.document ?? "" } : null}
        initial={input as unknown as OrderState}
      />
    </>
  );
}
