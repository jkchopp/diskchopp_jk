import { Card, PageHeader } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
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
        <CustomerForm c={null} people={people} />
      </Card>
    </>
  );
}
