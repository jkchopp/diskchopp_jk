import { Card, PageHeader } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { listActivePeople } from "@/server/services/users";
import { CustomerForm } from "../customer-form";

export const metadata = { title: "Novo cliente" };

export default async function NewCustomer() {
  const ctx = await requirePageCtx("customers.edit");
  const people = await listActivePeople(ctx);
  return (
    <>
      <PageHeader title="Novo cliente" />
      <Card>
        <CustomerForm c={null} people={people} cnpjPerms={{ lookup: can(ctx, "customers.registry_lookup"), paid: can(ctx, "customers.registry_paid"), updateExisting: can(ctx, "customers.edit") }} />
      </Card>
    </>
  );
}
