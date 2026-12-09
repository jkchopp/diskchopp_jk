import type { Metadata } from "next";
import Link from "next/link";
import { formatDateBR, todayISO } from "@/domain/dates";
import { EQUIPMENT_STATUS_LABEL, EQUIPMENT_STATUS_TONE } from "@/domain/labels";
import { formatBRL } from "@/domain/money";
import { Badge, FilterBar, FilterField, inputCls, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { listEquipment } from "@/server/services/equipment";
import { EquipmentForm } from "./forms";

export const metadata: Metadata = { title: "Equipamentos" };

export default async function EquipmentPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; atrasados?: string }> }) {
  const ctx = await requirePageCtx("equipment.view");
  const sp = await searchParams;
  const status = sp.status && sp.status in EQUIPMENT_STATUS_LABEL ? sp.status : undefined;
  const today = todayISO();
  let rows = await listEquipment(ctx, { q: sp.q?.slice(0, 80), status });
  const overdue = (r: (typeof rows)[number]) => ["at_event", "fixed_at_customer"].includes(r.status) && !!r.expectedReturnDate && r.expectedReturnDate < today;
  if (sp.atrasados === "1") rows = rows.filter(overdue);
  const showValue = can(ctx, "orders.view_costs") || can(ctx, "equipment.edit");
  const total = rows.filter((r) => r.status !== "written_off").reduce((a, r) => a + (r.internalValueCents ?? 0), 0);
  return (
    <>
      <PageHeader title="Equipamentos" subtitle="Chopeiras e acessórios: bem patrimonial, sem receita própria. Custódia, reservas por período e histórico." />
      {can(ctx, "equipment.edit") ? (
        <details className="mb-4 rounded-2xl border border-stone-200 bg-white p-4 dark:border-white/[0.06] dark:bg-stone-900">
          <summary className="cursor-pointer font-semibold">Novo equipamento</summary>
          <div className="mt-3">
            <EquipmentForm showValue={showValue} />
          </div>
        </details>
      ) : null}
      <FilterBar action="/equipamentos">
        <FilterField label="Busca">
          <input name="q" defaultValue={sp.q} placeholder="Código, nome, patrimônio" className={inputCls} />
        </FilterField>
        <FilterField label="Status">
          <select name="status" defaultValue={status ?? ""} className={inputCls}>
            <option value="">Todos</option>
            {Object.entries(EQUIPMENT_STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Retirada">
          <select name="atrasados" defaultValue={sp.atrasados ?? ""} className={inputCls}>
            <option value="">Todas</option>
            <option value="1">Atrasadas</option>
          </select>
        </FilterField>
      </FilterBar>
      <Table
        head={["Código", "Equipamento", "Status", "Com quem", "Desde / previsão", "Responsável", ...(showValue ? ["Valor patrimonial"] : [])]}
        empty={!rows.length}
        foot={
          showValue ? (
            <tr>
              <Td colSpan={6}>Total patrimonial (exceto baixados)</Td>
              <Td num>{formatBRL(total)}</Td>
            </tr>
          ) : undefined
        }
      >
        {rows.map((r) => (
          <tr key={r.id}>
            <Td>
              <Link href={`/equipamentos/${r.id}`} className="font-medium text-brand-800 hover:underline dark:text-brand-200">
                {r.code}
              </Link>
            </Td>
            <Td>
              {r.name}
              <div className="text-xs text-stone-500">
                {r.category}
                {r.assetTag ? ` · pat. ${r.assetTag}` : ""}
              </div>
            </Td>
            <Td>
              <StatusBadge labels={EQUIPMENT_STATUS_LABEL} tones={EQUIPMENT_STATUS_TONE} value={r.status} />
            </Td>
            <Td>{r.customerName ?? r.currentLocation ?? "Depósito"}</Td>
            <Td>
              {r.expectedReturnDate ? formatDateBR(r.expectedReturnDate) : "—"} {overdue(r) ? <Badge tone="red">atrasada</Badge> : null}
            </Td>
            <Td>{r.responsibleName ?? "—"}</Td>
            {showValue ? <Td num>{formatBRL(r.internalValueCents)}</Td> : null}
          </tr>
        ))}
      </Table>
    </>
  );
}
