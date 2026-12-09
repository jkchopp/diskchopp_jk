import type { Metadata } from "next";
import { todayISO } from "@/domain/dates";
import { PageHeader } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { getCustomer360 } from "@/server/services/customers";
import { OrderForm } from "../order-form";
import { buildFormOptions } from "../form-options";

export const metadata: Metadata = { title: "Novo pedido" };

export default async function NewOrderPage({ searchParams }: { searchParams: Promise<{ cliente?: string }> }) {
  const ctx = await requirePageCtx("orders.create");
  const sp = await searchParams;
  const options = await buildFormOptions(ctx);
  let customer = null;
  if (sp.cliente && /^[0-9a-f-]{36}$/i.test(sp.cliente)) {
    const c = await getCustomer360(ctx, sp.cliente).catch(() => null);
    if (c) customer = { id: c.customer.id, name: c.customer.name, kind: c.customer.kind, phone: c.customer.phone, document: c.customer.document, address: c.customer.address };
  }
  return (
    <>
      <PageHeader title="Novo pedido" subtitle="Preencha as abas; o resumo ao lado mostra totais, origem dos preços e margem em tempo real." />
      <OrderForm
        locked="none"
        options={options}
        initialCustomer={customer}
        initial={{ customerId: customer?.id ?? "", orderDate: todayISO(), deliveryAddress: (customer?.address as object) ?? {}, items: [], services: [], equipment: [], paymentPlan: [], additions: [] }}
      />
    </>
  );
}
