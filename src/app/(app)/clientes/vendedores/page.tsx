import type { Metadata } from "next";
import Link from "next/link";
import { ConfirmAction } from "@/components/forms";
import { Badge, Card, PageHeader, Table, Td } from "@/components/ui";
import { COMMISSION_RULE_TEXT } from "@/domain/commission";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { listSellers } from "@/server/services/sellers";
import { deleteSellerAction, setSellerActiveAction } from "../actions";
import { SellerForm } from "./seller-form";

export const metadata: Metadata = { title: "Vendedores" };

export default async function SellersPage({ searchParams }: { searchParams: Promise<{ editar?: string }> }) {
  const ctx = await requirePageCtx("customers.view");
  const sp = await searchParams;
  const list = await listSellers(ctx);
  const canEdit = can(ctx, "customers.edit");
  const editing = sp.editar ? list.find((s) => s.id === sp.editar) ?? null : null;
  const phone = (p: string) => (p.length === 11 ? `(${p.slice(0, 2)}) ${p.slice(2, 7)}-${p.slice(7)}` : p.length === 10 ? `(${p.slice(0, 2)}) ${p.slice(2, 6)}-${p.slice(6)}` : p);
  return (
    <>
      <PageHeader title="Vendedores" subtitle={`Quem trouxe o cliente. No cadastro do cliente, escolha o vendedor (opcional). Comissão: ${COMMISSION_RULE_TEXT}`} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Table head={["Vendedor", "Telefone", "Clientes", "Situação", ""]} empty={!list.length}>
            {list.map((s) => (
              <tr key={s.id}>
                <Td>
                  <div className="font-medium">{s.name}</div>
                  {s.notes ? <div className="text-xs text-stone-500">{s.notes}</div> : null}
                </Td>
                <Td>{s.phone ? phone(s.phone) : "—"}</Td>
                <Td num>
                  {s.customers ? (
                    <Link href={`/clientes?tab=fixos&vendedor=${s.id}`} className="text-brand-800 underline dark:text-brand-200" aria-label={`Ver clientes de ${s.name}`}>
                      {s.customers}
                    </Link>
                  ) : (
                    0
                  )}
                </Td>
                <Td>{s.active ? <Badge tone="green">Ativo</Badge> : <Badge tone="gray">Inativo</Badge>}</Td>
                <Td>
                  <div className="flex flex-wrap justify-end gap-2 text-sm">
                    {can(ctx, "reports.view") ? (
                      <Link href={`/relatorios?r=comissoes&vendedor=${s.id}`} className="text-brand-800 underline dark:text-brand-200">
                        Comissão
                      </Link>
                    ) : null}
                    {canEdit ? (
                      <>
                        <Link href={`/clientes/vendedores?editar=${s.id}`} className="text-brand-800 underline dark:text-brand-200">
                          Editar
                        </Link>
                        <ConfirmAction
                          action={setSellerActiveAction}
                          hidden={{ id: s.id, active: s.active ? "0" : "1" }}
                          label={s.active ? "Desativar" : "Reativar"}
                          variant="secondary"
                          title={s.active ? `Desativar ${s.name}` : `Reativar ${s.name}`}
                          description={s.active ? "O vendedor some da lista do cadastro de clientes. Os clientes já vinculados continuam com ele e entram na comissão." : "O vendedor volta a aparecer no cadastro de clientes."}
                        />
                        {s.customers === 0 ? (
                          <ConfirmAction action={deleteSellerAction} hidden={{ id: s.id }} label="Excluir" title={`Excluir ${s.name}`} description="Só é possível excluir vendedor sem clientes vinculados." />
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        </div>
        {canEdit ? (
          <Card title={editing ? `Editar ${editing.name}` : "Novo vendedor"}>
            <SellerForm key={editing?.id ?? "novo"} seller={editing} />
          </Card>
        ) : null}
      </div>
    </>
  );
}
