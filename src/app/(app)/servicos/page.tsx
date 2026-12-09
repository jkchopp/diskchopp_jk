import type { Metadata } from "next";
import Link from "next/link";
import { formatDateBR } from "@/domain/dates";
import { SERVICE_STATUS_LABEL, type ServiceStatus } from "@/domain/labels";
import { centsToInput, formatBRL } from "@/domain/money";
import { Badge, Card, PageHeader, Table, Tabs, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { listCatalog, listExecutions } from "@/server/services/tech-services";
import { ExecutionForm, ServiceForm } from "./forms";
import { CATEGORY_OPTIONS } from "./options";

export const metadata: Metadata = { title: "Serviços técnicos" };

const TONE: Record<ServiceStatus, "amber" | "blue" | "green" | "red"> = { scheduled: "amber", in_progress: "blue", done: "green", cancelled: "red" };

export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ tab?: string; status?: string }> }) {
  const ctx = await requirePageCtx(["services.view", "agenda.execute"]);
  const sp = await searchParams;
  const tab = sp.tab === "catalogo" ? "catalogo" : "execucoes";
  const canEdit = can(ctx, "services.edit");
  const canCatalog = can(ctx, "services.view");
  return (
    <>
      <PageHeader title="Serviços técnicos" subtitle="Instalação, retirada, higienização e manutenção. Serviços vendidos no pedido geram tarefa na agenda." />
      {canCatalog ? (
        <Tabs base="/servicos" current={tab} tabs={[{ key: "execucoes", label: "Execuções" }, { key: "catalogo", label: "Catálogo" }]} />
      ) : null}
      {tab === "catalogo" && canCatalog ? <Catalog canEdit={canEdit} ctx={ctx} /> : <Executions ctx={ctx} status={sp.status} canEdit={canEdit} />}
    </>
  );
}

async function Catalog({ ctx, canEdit }: { ctx: Awaited<ReturnType<typeof requirePageCtx>>; canEdit: boolean }) {
  const list = await listCatalog(ctx, true);
  const cat = (k: string) => CATEGORY_OPTIONS.find((c) => c.value === k)?.label ?? k;
  return (
    <div className="space-y-4">
      {canEdit ? (
        <details className="rounded-2xl border border-stone-200 bg-white p-4 dark:border-white/[0.06] dark:bg-stone-900">
          <summary className="cursor-pointer font-semibold">Novo serviço</summary>
          <div className="mt-3">
            <ServiceForm />
          </div>
        </details>
      ) : null}
      {list.map((s) => (
        <Card key={s.id} title={<span>{s.name} {s.status !== "active" ? <Badge tone="red">Inativo</Badge> : null}</span>} actions={<span className="text-sm">{cat(s.category)} · {formatBRL(s.priceCents)}</span>}>
          {s.description ? <p className="mb-2 text-sm">{s.description}</p> : null}
          {(s.checklist as string[]).length ? (
            <ul className="list-inside list-disc text-sm text-stone-600 dark:text-stone-400">
              {(s.checklist as string[]).map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          ) : null}
          {canEdit ? (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-medium">Editar</summary>
              <div className="mt-3">
                <ServiceForm initial={{ id: s.id, name: s.name, description: s.description ?? "", category: s.category, price: centsToInput(s.priceCents), status: s.status, checklist: s.checklist as string[] }} />
              </div>
            </details>
          ) : null}
        </Card>
      ))}
    </div>
  );
}

async function Executions({ ctx, status, canEdit }: { ctx: Awaited<ReturnType<typeof requirePageCtx>>; status?: string; canEdit: boolean }) {
  const valid = status && status in SERVICE_STATUS_LABEL ? status : undefined;
  const rows = await listExecutions(ctx, valid);
  return (
    <>
      <nav className="mb-3 flex flex-wrap gap-3 text-sm" aria-label="Filtrar por status">
        <Link href="/servicos" className={!valid ? "font-semibold" : "underline"}>
          Todos
        </Link>
        {(Object.keys(SERVICE_STATUS_LABEL) as ServiceStatus[]).map((k) => (
          <Link key={k} href={`/servicos?status=${k}`} className={valid === k ? "font-semibold" : "underline"}>
            {SERVICE_STATUS_LABEL[k]}
          </Link>
        ))}
      </nav>
      <Table head={["Data", "Pedido", "Cliente", "Serviço", "Equipamento", "Responsável", "Valor", "Status / execução"]} empty={!rows.length}>
        {rows.map((r) => (
          <tr key={r.id}>
            <Td>{formatDateBR(r.scheduledDate)}</Td>
            <Td>
              <Link href={`/pedidos/${r.orderId}`} className="underline">
                #{r.orderNumber}
              </Link>
            </Td>
            <Td>{r.customerName}</Td>
            <Td>{r.description}</Td>
            <Td>{r.equipmentCode ?? "—"}</Td>
            <Td>{r.responsibleName ?? "—"}</Td>
            <Td num>{r.unitCents === null ? "—" : formatBRL(r.unitCents * (r.quantity ?? 1))}</Td>
            <Td>
              <Badge tone={TONE[r.status as ServiceStatus]}>{SERVICE_STATUS_LABEL[r.status as ServiceStatus]}</Badge>
              {canEdit || r.responsibleId === ctx.user.id ? <ExecutionForm id={r.id} status={r.status} notes={r.executionNotes ?? ""} /> : r.executionNotes ? <div className="text-xs">{r.executionNotes}</div> : null}
            </Td>
          </tr>
        ))}
      </Table>
    </>
  );
}
