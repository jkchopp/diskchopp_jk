import { Card, PageHeader } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { listActivePeople } from "@/server/services/users";
import { sellerOptions } from "@/server/services/sellers";
import { CustomerForm } from "../customer-form";

export const metadata = { title: "Novo cliente" };

export default async function NewCustomer() {
  const ctx = await requirePageCtx("customers.edit");
  const [people, sellers] = await Promise.all([listActivePeople(ctx), sellerOptions(ctx, null)]);
  return (
    <>
      <PageHeader title="Novo cliente" />
      <Card>
        <CustomerForm c={null} people={people} sellers={sellers} cnpjPerms={{ lookup: can(ctx, "customers.registry_lookup"), paid: can(ctx, "customers.registry_paid"), updateExisting: can(ctx, "customers.edit") }} />
      </Card>
    </>
  );
}
