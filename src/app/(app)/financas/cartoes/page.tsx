import type { Metadata } from "next";
import Link from "next/link";
import { formatDateBR, todayISO } from "@/domain/dates";
import { formatBRL } from "@/domain/money";
import { PAYMENT_METHOD_LABEL, type PaymentMethod } from "@/domain/payments";
import { Badge, Money, PageHeader, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { listCardReceivables } from "@/server/services/finance";
import { listAccounts } from "@/server/services/settings";
import { SettleCardForm } from "../../pedidos/[id]/panels";
import { settleCardAction } from "../../pedidos/actions";

export const metadata: Metadata = { title: "Recebíveis de cartão" };

export default async function CardsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requirePageCtx("finance.view");
  const sp = await searchParams;
  const status = ["pending", "settled", "reversed"].includes(sp.status ?? "") ? sp.status : "pending";
  const [rows, accounts] = await Promise.all([listCardReceivables(ctx, status), listAccounts(ctx)]);
  const today = todayISO();
  const canSettle = can(ctx, "finance.payment_register") && status === "pending";
  return (
    <>
      <PageHeader title="Recebíveis de cartão" subtitle="Débito e crédito ficam pendentes até a conciliação do crédito da operadora (valor líquido real)." />
      <nav className="mb-3 flex gap-3 text-sm">
        {[
          ["pending", "Pendentes"],
          ["settled", "Liquidados"],
          ["reversed", "Estornados"],
        ].map(([k, l]) => (
          <Link key={k} href={`/financas/cartoes?status=${k}`} className={status === k ? "font-semibold" : "underline"}>
            {l}
          </Link>
        ))}
      </nav>
      <Table head={["Previsto", "Pedido", "Forma", "Bruto", "Taxa", "Líquido previsto", status === "settled" ? "Líquido real" : "Conciliar"]} empty={!rows.length}>
        {rows.map((r) => (
          <tr key={r.r.id}>
            <Td>
              {formatDateBR(r.r.expectedDate)} {status === "pending" && r.r.expectedDate < today ? <Badge tone="amber">atrasado</Badge> : null}
            </Td>
            <Td>{r.orderNumber ? `#${r.orderNumber}` : "—"}</Td>
            <Td>
              {PAYMENT_METHOD_LABEL[r.method as PaymentMethod]} {r.installments > 1 ? `${r.installments}x` : ""}
            </Td>
            <Td num>
              <Money cents={r.r.grossCents} />
            </Td>
            <Td num>{formatBRL(r.r.feeCents)}</Td>
            <Td num>
              <Money cents={r.r.netCents} />
            </Td>
            <Td>
              {status === "settled" ? (
                <span>
                  {formatBRL(r.r.settledNetCents)} em {formatDateBR(r.r.settledOn)}
                </span>
              ) : canSettle ? (
                <SettleCardForm action={settleCardAction} receivableId={r.r.id} netCents={r.r.netCents} accounts={accounts.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name }))} />
              ) : null}
            </Td>
          </tr>
        ))}
      </Table>
    </>
  );
}
