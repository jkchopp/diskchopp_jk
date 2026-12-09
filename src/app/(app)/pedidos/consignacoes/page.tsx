import type { Metadata } from "next";
import Link from "next/link";
import { formatDateBR } from "@/domain/dates";
import { Badge, Money, PageHeader, Stat, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { listConsignments } from "@/server/services/consignment";

export const metadata: Metadata = { title: "Consignações pendentes" };

export default async function ConsignmentsPage({ searchParams }: { searchParams: Promise<{ todas?: string }> }) {
  const ctx = await requirePageCtx(["consignment.manage", "orders.view", "finance.view"]);
  const sp = await searchParams;
  const rows = await listConsignments(ctx, { onlyOpen: sp.todas !== "1" });
  const byCustomer = new Map<string, typeof rows>();
  for (const r of rows) byCustomer.set(r.customerName, [...(byCustomer.get(r.customerName) ?? []), r]);
  const potential = rows.reduce((a, r) => a + r.potentialCents, 0);
  const due = rows.reduce((a, r) => a + r.openDueCents, 0);
  return (
    <>
      <PageHeader
        title="Consignações"
        subtitle="Pendências por cliente. Potencial (barris ainda no cliente) é diferente do valor devido (consumo já apurado)."
        actions={<Link className="text-sm text-brand-800 underline dark:text-brand-200" href={sp.todas === "1" ? "/pedidos/consignacoes" : "/pedidos/consignacoes?todas=1"}>{sp.todas === "1" ? "Somente pendentes" : "Ver todas"}</Link>}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Barris pendentes" value={rows.reduce((a, r) => a + r.pending, 0)} />
        <Stat label="Potencial" value={<Money cents={potential} />} hint="Não é valor devido" />
        <Stat label="Devido em aberto" value={<Money cents={due} />} hint="Consumo apurado não recebido" />
        <Stat label="Recolha atrasada" value={rows.filter((r) => r.overdue).length} />
      </div>
      {[...byCustomer.entries()].map(([name, list]) => (
        <section key={name} className="mb-5">
          <h2 className="mb-2 font-semibold">{name}</h2>
          <Table head={["Pedido", "Produto", "Entregue em", "Recolha prevista", "Dias", "Entregue", "Consumido", "Devolvido", "Pendente", "Potencial", "Devido aberto"]}>
            {list.map((r) => (
              <tr key={r.id}>
                <Td>
                  <Link href={`/pedidos/${r.orderId}`} className="font-medium text-brand-800 underline dark:text-brand-200">
                    #{r.orderNumber}
                  </Link>
                </Td>
                <Td>
                  {r.product} {r.liters} L
                </Td>
                <Td>{r.deliveredAt ? formatDateBR(r.deliveredAt.toISOString()) : "—"}</Td>
                <Td>
                  {formatDateBR(r.expectedPickupDate)} {r.overdue ? <Badge tone="red">atrasada</Badge> : null}
                </Td>
                <Td num>{r.daysOpen}</Td>
                <Td num>{r.delivered}</Td>
                <Td num>{r.consumed}</Td>
                <Td num>
                  {r.returnedOk}
                  {r.returnedLoss ? ` (+${r.returnedLoss} perda)` : ""}
                </Td>
                <Td num>{r.pending}</Td>
                <Td num>
                  <Money cents={r.potentialCents} />
                </Td>
                <Td num>
                  <Money cents={r.openDueCents} />
                </Td>
              </tr>
            ))}
          </Table>
        </section>
      ))}
      {!rows.length ? <p className="text-sm text-stone-500">Nenhuma consignação pendente.</p> : null}
    </>
  );
}
