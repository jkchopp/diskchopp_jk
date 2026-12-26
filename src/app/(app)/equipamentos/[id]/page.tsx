import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDateBR, formatDateTimeBR } from "@/domain/dates";
import { EQUIPMENT_STATUS_LABEL, EQUIPMENT_STATUS_TONE } from "@/domain/labels";
import { centsToInput, formatBRL } from "@/domain/money";
import { Card, DL, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { NotFoundError } from "@/server/errors";
import { allCustomerOptions, customerHint } from "@/server/services/customers";
import { getEquipment } from "@/server/services/equipment";
import { listActivePeople } from "@/server/services/users";
import { AvailabilityForm, EquipmentForm, MoveForm } from "../forms";

export const metadata: Metadata = { title: "Equipamento" };

const MOVE_LABEL: Record<string, string> = {
  register: "Cadastro",
  reserve: "Reserva",
  release: "Liberação de reserva",
  dispatch: "Saída para cliente",
  maintenance_start: "Manutenção (início)",
  maintenance_end: "Manutenção (fim)",
  sanitization: "Higienização",
  return: "Retorno",
  transfer: "Transferência",
  withdraw: "Retirada",
  write_off: "Baixa",
  fix: "Fixado em cliente",
};

function fmtRange(r: string) {
  const m = /^[[(]"?([^",]*)"?,"?([^")]*)"?[\])]$/.exec(r);
  if (!m) return r;
  return `${m[1] ? formatDateTimeBR(m[1]) : "—"} → ${m[2] ? formatDateTimeBR(m[2]) : "sem data"}`;
}

export default async function EquipmentDetail({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePageCtx("equipment.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let e: Awaited<ReturnType<typeof getEquipment>>;
  try {
    e = await getEquipment(ctx, id);
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
  const canEdit = can(ctx, "equipment.edit");
  const showValue = e.internalValueCents !== null;
  const [custs, people] = canEdit ? await Promise.all([allCustomerOptions(ctx), listActivePeople(ctx)]) : [[], []];
  return (
    <>
      <PageHeader title={`${e.code} — ${e.name}`} subtitle={<StatusBadge labels={EQUIPMENT_STATUS_LABEL} tones={EQUIPMENT_STATUS_TONE} value={e.status} />} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Dados">
          <DL
            items={[
              ["Categoria", e.category],
              ["Patrimônio", e.assetTag],
              ["Nº de série", e.serialNumber],
              ["Torneiras", String(e.taps)],
              ["Peso", e.weightKg ? `${e.weightKg} kg` : null],
              ["Conservação", e.condition],
              ["Valor patrimonial", showValue ? formatBRL(e.internalValueCents) : null],
              ["Com", e.customerName ? <Link href={`/clientes/${e.currentCustomerId}`} className="underline">{e.customerName}</Link> : (e.currentLocation ?? "Depósito")],
              ["Desde", e.custodySince ? formatDateTimeBR(e.custodySince) : null],
              ["Previsão de retirada", e.expectedReturnDate ? formatDateBR(e.expectedReturnDate) : null],
              ["Responsável", e.responsibleName],
              ["Especificações", e.specs],
            ]}
          />
        </Card>
        <div className="space-y-4 lg:col-span-2">
          <Card title="Reservas ativas">
            <Table head={["Pedido", "Modo", "Período"]} empty={!e.reservations.length}>
              {e.reservations.map((r) => (
                <tr key={r.id}>
                  <Td>{r.orderId ? <Link href={`/pedidos/${r.orderId}`} className="underline">#{r.orderNumber}</Link> : "—"}</Td>
                  <Td>{r.mode === "fixed" ? "Ponto fixo" : "Temporária"}</Td>
                  <Td>{fmtRange(String(r.period))}</Td>
                </tr>
              ))}
            </Table>
            <div className="mt-4">
              <AvailabilityForm equipmentId={e.id} />
            </div>
          </Card>
          {canEdit ? (
            <Card title="Registrar movimentação">
              <MoveForm equipmentId={e.id} customers={custs.map((c) => ({ id: c.id, name: c.name, hint: customerHint(c) }))} people={people} />
            </Card>
          ) : null}
        </div>
      </div>
      <Card title="Histórico" className="mt-4">
        <Table head={["Quando", "Movimento", "De → para", "Cliente / pedido", "Local", "Usuário", "Obs."]} empty={!e.history.length}>
          {e.history.map((h) => (
            <tr key={h.id}>
              <Td>{formatDateTimeBR(h.occurredAt)}</Td>
              <Td>{MOVE_LABEL[h.kind] ?? h.kind}</Td>
              <Td>
                {h.fromStatus ? EQUIPMENT_STATUS_LABEL[h.fromStatus as keyof typeof EQUIPMENT_STATUS_LABEL] : "—"} → {h.toStatus ? EQUIPMENT_STATUS_LABEL[h.toStatus as keyof typeof EQUIPMENT_STATUS_LABEL] : "—"}
              </Td>
              <Td>
                {h.customerName ?? "—"}
                {h.orderNumber ? ` · #${h.orderNumber}` : ""}
              </Td>
              <Td>{h.location ?? "—"}</Td>
              <Td>{h.userName ?? "—"}</Td>
              <Td>{h.notes}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      {canEdit ? (
        <details className="mt-4 rounded-2xl border border-stone-200 bg-white p-4 dark:border-white/[0.06] dark:bg-stone-900">
          <summary className="cursor-pointer font-semibold">Editar cadastro</summary>
          <div className="mt-3">
            <EquipmentForm
              showValue={showValue}
              initial={{ id: e.id, name: e.name, category: e.category, code: e.code, assetTag: e.assetTag ?? "", internalValue: centsToInput(e.internalValueCents), serialNumber: e.serialNumber ?? "", taps: e.taps, weightKg: e.weightKg ?? "", specs: e.specs ?? "", condition: e.condition ?? "" }}
            />
          </div>
        </details>
      ) : null}
    </>
  );
}
