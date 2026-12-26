import { redirect } from "next/navigation";
import { Card, LinkButton, PageHeader } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { ImportOrders } from "./import-orders";

export const metadata = { title: "Importar pedidos" };

export default async function ImportOrdersPage() {
  const ctx = await requirePageCtx("orders.create");
  if (!can(ctx, "finance.payment_register")) redirect("/sem-permissao");
  return (
    <>
      <PageHeader
        title="Importar pedidos"
        subtitle="Traga os pedidos do Base44 com clientes, itens, cobranças e pagamentos."
        actions={<LinkButton href="/pedidos">Voltar</LinkButton>}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <ImportOrders />
        <Card title="Como funciona">
          <ol className="list-decimal space-y-2 pl-5 text-sm text-stone-600 dark:text-stone-300">
            <li>
              Envie a planilha exportada do Base44 (<strong>.xlsx</strong>) com as abas <strong>Pedidos</strong> e <strong>Itens</strong>. As abas <strong>Serviços e equipamentos</strong> e{" "}
              <strong>Pagamentos</strong> também são lidas.
            </li>
            <li>
              Cada pedido é ligado ao cliente pelo nome, mesmo com diferenças de acento, maiúsculas ou “(SETS)”. Os casos em dúvida aparecem na prévia para você escolher.
            </li>
            <li>O pedido mantém o número do Base44, o status, a cobrança e os pagamentos já recebidos. O estoque não é alterado.</li>
            <li>Produtos e serviços que ainda não existem são cadastrados automaticamente. Itens avulsos (refrigerante, gás, chopeira) entram como acréscimo do pedido.</li>
          </ol>
          <p className="mt-3 text-xs text-stone-500 dark:text-stone-400">
            Pode enviar a mesma planilha de novo: pedidos já importados são reconhecidos pelo número e não se repetem.
          </p>
        </Card>
      </div>
    </>
  );
}
