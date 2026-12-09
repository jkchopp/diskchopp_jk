import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatDateTimeBR } from "@/domain/dates";
import { COUNT_STATUS_LABEL } from "@/domain/labels";
import { ConfirmAction } from "@/components/forms";
import { Badge, LinkButton, PageHeader, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { NotFoundError } from "@/server/errors";
import { getCount } from "@/server/services/stock";
import { approveCountAction, cancelCountAction } from "../../actions";
import { CountSheet } from "../../forms";
import { PrintButton } from "./print-button";

export const metadata: Metadata = { title: "Contagem de estoque" };

export default async function CountPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePageCtx("stock.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let d: Awaited<ReturnType<typeof getCount>>;
  try {
    d = await getCount(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const c = d.count;
  const status = c.status as keyof typeof COUNT_STATUS_LABEL;
  const lines = d.lines.map((l) => ({ id: l.id, label: `${l.brand} · ${l.productName} ${l.liters} L`, referenceQty: l.referenceQty, countedQty: l.countedQty, justification: l.justification, movedAfterCutoff: l.movedAfterCutoff }));
  const divergent = d.lines.filter((l) => l.divergence);
  return (
    <>
      <PageHeader
        title={`Contagem #${c.number}`}
        subtitle={
          <span>
            Corte {formatDateTimeBR(c.cutoffAt)} · <Badge tone={status === "approved" ? "green" : status === "cancelled" ? "red" : "amber"}>{COUNT_STATUS_LABEL[status]}</Badge>
          </span>
        }
        actions={
          <>
            <LinkButton href="/estoque?tab=contagens">Voltar</LinkButton>
            <PrintButton />
            {status === "review" && can(ctx, "stock.approve") ? (
              <ConfirmAction
                action={approveCountAction}
                variant="primary"
                label="Aprovar"
                title="Aprovar contagem"
                hidden={{ countId: c.id }}
                description={`${divergent.length} divergência(s). O ajuste de cada item é contado − referência no corte; movimentações posteriores ao corte permanecem no livro.`}
              />
            ) : null}
            {(status === "open" || status === "review") && can(ctx, "stock.approve") ? <ConfirmAction action={cancelCountAction} label="Cancelar" title="Cancelar contagem" requireReason hidden={{ countId: c.id }} /> : null}
          </>
        }
      />
      {status === "open" && can(ctx, "stock.count") ? (
        <div className="no-print">
          <CountSheet countId={c.id} lines={lines} editable />
        </div>
      ) : null}
      <div className={status === "open" && can(ctx, "stock.count") ? "hidden print:block" : ""}>
        <Table head={["Produto", "Referência", "Contado", "Divergência", "Após corte", "Justificativa", ...(status === "approved" ? ["Ajuste"] : [])]}>
          {d.lines.map((l) => (
            <tr key={l.id}>
              <Td>
                {l.brand} · {l.productName} {l.liters} L
              </Td>
              <Td num>{l.referenceQty}</Td>
              <Td num>{l.countedQty ?? "____"}</Td>
              <Td num>{l.divergence === null ? "" : l.divergence > 0 ? `+${l.divergence}` : l.divergence}</Td>
              <Td num>{l.movedAfterCutoff || ""}</Td>
              <Td>{l.justification}</Td>
              {status === "approved" ? <Td num>{l.adjustmentQty ?? 0}</Td> : null}
            </tr>
          ))}
        </Table>
      </div>
    </>
  );
}
