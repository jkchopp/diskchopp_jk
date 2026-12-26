import { notFound } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { getCustomer360 } from "@/server/services/customers";
import { listActivePeople } from "@/server/services/users";
import { sellerOptions } from "@/server/services/sellers";
import { CustomerForm } from "../../customer-form";

export const metadata = { title: "Editar cliente" };

export default async function EditCustomer({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePageCtx("customers.edit");
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await getCustomer360(ctx, id).catch(() => null);
  if (!d) notFound();
  const [people, sellers] = await Promise.all([listActivePeople(ctx), sellerOptions(ctx, d.customer.sellerId)]);
  return (
    <>
      <PageHeader title={`Editar ${d.customer.name}`} />
      <Card>
        <CustomerForm c={d.customer as never} people={people} sellers={sellers} cnpjPerms={{ lookup: can(ctx, "customers.registry_lookup"), paid: can(ctx, "customers.registry_paid"), updateExisting: can(ctx, "customers.edit") }} />
      </Card>
    </>
  );
}
