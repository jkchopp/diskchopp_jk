import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDateBR, formatDateTimeBR, todayISO } from "@/domain/dates";
import { CUSTOMER_KIND_LABEL, EQUIPMENT_STATUS_LABEL, FUNNEL_STAGES, ORDER_STATUS_LABEL, ORDER_STATUS_TONE, PARTNERSHIP_STAGES, SERVICE_STATUS_LABEL } from "@/domain/labels";
import { formatBRL, formatPerLiter } from "@/domain/money";
import { ConfirmAction } from "@/components/forms";
import { Badge, Card, DL, LinkButton, Money, PageHeader, Stat, StatusBadge, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { NotFoundError } from "@/server/errors";
import { allCustomerOptions, customerHint, documentDuplicates, getCustomer360 } from "@/server/services/customers";
import { SearchSelectField } from "@/components/search-select";
import { formatTaxId } from "@/domain/tax-id";
import { VERIFICATION_LABEL, type RegistryInfo } from "@/domain/registry";
import { listProducts } from "@/server/services/products";
import { listActivePeople } from "@/server/services/users";
import { completeCrmTaskAction, deletePriceAction, endPriceAction, mergeCustomersAction } from "../actions";
import { InteractionForm, PriceForm, TaskForm } from "./crm-forms";

export const metadata: Metadata = { title: "Cliente" };

const INTERACTION_LABEL: Record<string, string> = { call: "Ligação", whatsapp: "WhatsApp", visit: "Visita", email: "E-mail", note: "Anotação", occurrence: "Ocorrência" };
const WEEKDAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePageCtx(["customers.view", "orders.view"]);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let d: Awaited<ReturnType<typeof getCustomer360>>;
  try {
    d = await getCustomer360(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const c = d.customer;
  const canEdit = can(ctx, "customers.edit");
  const canPrices = can(ctx, "customers.prices");
  const registry = (c.registry ?? null) as RegistryInfo | null;
  const regAddr = (c.registeredAddress ?? {}) as { street?: string; number?: string; complement?: string; district?: string; city?: string; state?: string; zip?: string };
  const [prods, people, mergeCandidates, sameDoc] = await Promise.all([
    canPrices ? listProducts(ctx) : Promise.resolve([]),
    canEdit ? listActivePeople(ctx) : Promise.resolve([]),
    canEdit && can(ctx, "customers.merge") ? allCustomerOptions(ctx, c.kind as "fixed" | "event") : Promise.resolve([]),
    c.document && !c.mergedIntoId ? documentDuplicates(ctx, c.id, c.document) : Promise.resolve([]),
  ]);
  const today = todayISO();
  const stage = c.kind === "fixed" ? PARTNERSHIP_STAGES.find((s) => s.key === c.partnershipStage)?.label : FUNNEL_STAGES.find((s) => s.key === c.funnelStage)?.label;
  const addr = c.address as { street?: string; number?: string; complement?: string; district?: string; city?: string; state?: string; zip?: string; lat?: number | null } | null;
  const resp = (c.responsible ?? {}) as { name?: string; document?: string; phone?: string; email?: string; address?: { street?: string; number?: string; complement?: string; district?: string; city?: string; state?: string; zip?: string } };
  const isPj = c.document ? c.document.length !== 11 : !!resp.name;
  const ra = resp.address ?? {};
  const fmtAddr = (x: { street?: string; number?: string; complement?: string; district?: string; city?: string; state?: string; zip?: string }) =>
    x.street ? `${x.street}, ${x.number || "s/n"}${x.complement ? ` — ${x.complement}` : ""} · ${x.district ?? ""} · ${x.city ?? ""}/${x.state ?? ""}${x.zip ? ` · CEP ${x.zip}` : ""}` : "";
  const contacts = (c.contacts as { name: string; role?: string; phone?: string }[] | null) ?? [];
  // Litragens salvas juntas (mesmo produto, tipo, preço e gravação) aparecem numa linha só.
  const agrupar = (lista: typeof d.prices) => {
    const m = new Map<string, (typeof d.prices)[number][]>();
    for (const p of lista) {
      const k = [p.productId, p.kind, p.priceE4, p.batchId ?? p.id, p.validTo ? new Date(p.validTo).getTime() : ""].join("|");
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    return [...m.values()].map((g) => {
      const ord = [...g].sort((a, b) => a.liters - b.liters);
      return { ...ord[0], ids: ord.map((x) => x.id), litros: ord.map((x) => x.liters) };
    });
  };
  const activePrices = agrupar(d.prices.filter((p) => !p.validTo));
  const priceHistory = agrupar(d.prices.filter((p) => p.validTo));
  return (
    <>
      <PageHeader
        title={c.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={c.kind === "fixed" ? "blue" : "amber"}>{CUSTOMER_KIND_LABEL[c.kind as "fixed" | "event"]}</Badge>
            {stage ? <Badge>{stage}</Badge> : null}
            {c.commercialStatus === "inactive" ? <Badge tone="red">Inativo</Badge> : null}
            {registry?.needsReview ? <Badge tone="red">Situação cadastral: {registry.status?.text ?? "revisar"}</Badge> : null}
            {sameDoc.length ? <Badge tone="amber">Documento repetido em {sameDoc.length} outro(s) cadastro(s)</Badge> : null}
            {c.mergedIntoId ? (
              <Link className="underline" href={`/clientes/${c.mergedIntoId}`}>
                Mesclado em outro cadastro
              </Link>
            ) : null}
          </span>
        }
        actions={
          <>
            {can(ctx, "orders.create") && !c.mergedIntoId ? (
              <LinkButton href={`/pedidos/novo?cliente=${c.id}`} variant="primary">
                Novo pedido
              </LinkButton>
            ) : null}
            {canEdit ? <LinkButton href={`/clientes/${c.id}/editar`}>Editar</LinkButton> : null}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="Último pedido" value={formatDateBR(d.metrics.lastOrderDate)} />
        <Stat label="Pedidos válidos" value={d.metrics.orderCount} />
        <Stat label="Frequência" value={d.metrics.frequencyDays ? `${d.metrics.frequencyDays} dias` : "—"} />
        <Stat label="Média de litros" value={d.metrics.avgLiters ? `${d.metrics.avgLiters} L` : "—"} />
        <Stat label="Ticket médio" value={formatBRL(d.metrics.ticketCents)} />
        <Stat label="Total de litros" value={`${d.metrics.totalLiters} L`} hint={d.metrics.litersByBrand.map((b) => `${b.brand}: ${b.liters} L`).join(" · ") || undefined} />
        {d.metrics.receivableCents !== null ? <Stat label="Em aberto" value={formatBRL(d.metrics.receivableCents)} href="/financas/receber" /> : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Cadastro" className="lg:col-span-1">
          <DL
            items={[
              ["Razão social", c.legalName],
              ["Documento", c.document ? formatTaxId(c.document) : ""],
              ["Verificação", registry ? `${VERIFICATION_LABEL[registry.verification]}${registry.lookedUpAt ? ` · consultado em ${formatDateBR(registry.lookedUpAt.slice(0, 10))}` : ""}${registry.dataUpdatedAt ? ` · dados de ${formatDateBR(registry.dataUpdatedAt.slice(0, 10))}` : ""}${registry.stale ? " (cache antigo)" : ""}` : c.document ? "Não consultado" : ""],
              ...(registry?.source === "cnpja"
                ? ([
                    ["Matriz/filial", registry.head === true ? "Matriz" : registry.head === false ? "Filial" : "Não informado"],
                    ["Situação", `${registry.status?.text ?? "Não informado"}${registry.statusDate ? ` desde ${formatDateBR(registry.statusDate)}` : ""}`],
                    ["CNAE principal", registry.mainActivity ? `${registry.mainActivity.id} — ${registry.mainActivity.text ?? ""}` : "Não informado"],
                    ["Inscrição estadual", registry.stateRegistration ?? (registry.fiscal ? "Não informado" : "Não consultado")],
                  ] as [string, string][])
                : []),
              ["Endereço cadastral", regAddr.street ? `${regAddr.street}, ${regAddr.number ?? "s/n"}${regAddr.complement ? ` — ${regAddr.complement}` : ""} · ${regAddr.district ?? ""} · ${regAddr.city ?? ""}/${regAddr.state ?? ""}` : ""],
              ["Telefone", c.phone],
              ["Vendedor (indicação)", d.seller ? `${d.seller.name}${d.seller.active ? "" : " (inativo)"}` : null],
              ["E-mail", c.email],
              [isPj ? "Endereço da empresa" : "Endereço de residência", addr?.street ? `${addr.street}, ${addr.number ?? "s/n"}${addr.complement ? ` — ${addr.complement}` : ""} · ${addr.district ?? ""} · ${addr.city ?? ""}/${addr.state ?? ""}` : <Badge tone="amber">Endereço pendente</Badge>],
              ...(isPj
                ? ([
                    ["Responsável", resp.name ? `${resp.name}${resp.document ? ` · CPF ${formatTaxId(resp.document)}` : ""}` : <Badge tone="amber">Responsável pendente</Badge>],
                    ["Contato do responsável", [resp.phone, resp.email].filter(Boolean).join(" · ")],
                    ["Endereço do responsável", fmtAddr(ra)],
                  ] as [string, React.ReactNode][])
                : []),
              ["Contatos", contacts.map((k) => `${k.name}${k.role ? ` (${k.role})` : ""}${k.phone ? ` ${k.phone}` : ""}`).join("; ")],
              ["Atendimento", c.serviceHours],
              ["Dias de rota", ((c.routeDays as number[] | null) ?? []).map((n) => WEEKDAY_SHORT[n]).join(", ")],
              ["Condição de pagamento", c.paymentTerms],
              ["Origem do lead", c.leadSource],
              ["Motivo de perda", c.lossReason],
              ["Próximo contato", c.nextContactDate ? <span>{formatDateBR(c.nextContactDate)} {c.nextContactDate < today ? <Badge tone="red">vencido</Badge> : null}</span> : null],
              ["Próxima ação", c.nextAction],
              ["Observações", c.notes],
            ]}
          />
        </Card>

        <div className="space-y-4 lg:col-span-2">
          <Card title="Pedidos" actions={<Link href={`/pedidos?cliente=${c.id}`} className="text-sm underline">Ver todos</Link>}>
            <Table head={["Nº", "Data", "Evento", "Status", "Total"]} empty={!d.orders.length}>
              {d.orders.slice(0, 15).map((o) => (
                <tr key={o.id}>
                  <Td>
                    <Link href={`/pedidos/${o.id}`} className="font-medium text-brand-800 hover:underline dark:text-brand-200">
                      #{o.number}
                    </Link>
                  </Td>
                  <Td>{formatDateBR(o.orderDate)}</Td>
                  <Td>{formatDateBR(o.eventDate)}</Td>
                  <Td>
                    <StatusBadge labels={ORDER_STATUS_LABEL} tones={ORDER_STATUS_TONE} value={o.status} />
                  </Td>
                  <Td num>
                    <Money cents={o.dueTotalCents} />
                    {o.consignedPotentialCents ? <div className="text-xs text-stone-500">+ potencial consignado {formatBRL(o.consignedPotentialCents)}</div> : null}
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>

          {d.consignments.length || d.containers.length || d.fixedEquipment.length ? (
            <Card title="Em posse do cliente">
              {d.consignments.length ? (
                <Table head={["Pedido", "Barril", "Entregue", "Consumido", "Devolvido", "Pendente", "Potencial"]}>
                  {d.consignments.map((l) => {
                    const pend = l.delivered - l.consumed - l.returnedOk - l.returnedLoss;
                    return (
                      <tr key={l.id}>
                        <Td>
                          <Link href={`/pedidos/${l.orderId}`} className="underline">
                            ver pedido
                          </Link>
                        </Td>
                        <Td>{l.liters} L</Td>
                        <Td num>{l.delivered}</Td>
                        <Td num>{l.consumed}</Td>
                        <Td num>{l.returnedOk + l.returnedLoss}</Td>
                        <Td num>{pend}</Td>
                        <Td num>{formatBRL(pend * l.unitCents)}</Td>
                      </tr>
                    );
                  })}
                </Table>
              ) : null}
              {d.containers.length ? (
                <p className="mt-3 text-sm">
                  <strong>Vasilhames:</strong> {d.containers.map((k) => `${k.qty} × ${k.liters} L`).join(", ")}
                </p>
              ) : null}
              {d.fixedEquipment.length ? (
                <ul className="mt-3 space-y-1 text-sm">
                  {d.fixedEquipment.map((e) => (
                    <li key={e.id}>
                      <Link href={`/equipamentos/${e.id}`} className="underline">
                        {e.code} — {e.name}
                      </Link>{" "}
                      · {EQUIPMENT_STATUS_LABEL[e.status as keyof typeof EQUIPMENT_STATUS_LABEL] ?? e.status} · desde {formatDateTimeBR(e.custodySince)}
                      {e.expectedReturnDate && e.expectedReturnDate < today ? <Badge tone="red">devolução atrasada</Badge> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </Card>
          ) : null}

          {d.services.length ? (
            <Card title="Serviços técnicos">
              <ul className="space-y-1 text-sm">
                {d.services.map((s) => (
                  <li key={s.id}>
                    #{s.orderNumber} · {s.description} · {SERVICE_STATUS_LABEL[s.status as keyof typeof SERVICE_STATUS_LABEL] ?? s.status} {s.scheduledDate ? `· ${formatDateBR(s.scheduledDate)}` : ""}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>

      {can(ctx, "customers.view") ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Card title="Preços negociados" className="lg:col-span-2">
            <p className="mb-3 text-sm text-stone-600 dark:text-stone-400">
              Prioridade: preço manual do pedido &gt; exceção da litragem &gt; preço do cliente por litro &gt; preço padrão da litragem. Alterações encerram a regra vigente e ficam no histórico.
            </p>
            <Table head={["Produto", "Litragens", "Tipo", "Preço/L", "Barril", "Desde", "Motivo", ""]} empty={!activePrices.length}>
              {activePrices.map((p) => (
                <tr key={p.ids.join(",")}>
                  <Td className="min-w-40">
                    {p.brand} · {p.productName}
                  </Td>
                  <Td className="min-w-24">{p.litros.join(", ")} L</Td>
                  <Td className="whitespace-nowrap">{p.kind === "variant" ? <Badge tone="amber">Exceção</Badge> : "Por litro"}</Td>
                  <Td num>{formatPerLiter(p.priceE4)}</Td>
                  <Td num className="min-w-36">
                    <span className="inline-flex flex-col items-end gap-0.5">
                      {p.litros.map((l) => (
                        <span key={l} className="whitespace-nowrap">
                          {p.litros.length > 1 ? <span className="text-xs text-stone-500">{l} L · </span> : null}
                          {formatBRL(Math.round((p.priceE4 * l) / 100))}
                        </span>
                      ))}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap">{formatDateTimeBR(p.validFrom)}</Td>
                  <Td className="min-w-40">
                    {p.reason} {p.createdByName ? <span className="text-xs text-stone-500">({p.createdByName})</span> : null}
                  </Td>
                  <Td className="whitespace-nowrap">
                    {canPrices ? (
                      <div className="flex flex-nowrap justify-end gap-2">
                        <ConfirmAction
                          action={endPriceAction}
                          label="Encerrar"
                          variant="secondary"
                          title="Encerrar preço negociado"
                          requireReason
                          hidden={{ priceId: p.ids.join(",") }}
                          description={`${p.brand} · ${p.productName} ${p.litros.join(", ")} L a ${formatPerLiter(p.priceE4)}. A regra deixa de valer e fica no histórico. Os próximos pedidos usam a próxima regra da prioridade.`}
                        />
                        <ConfirmAction
                          action={deletePriceAction}
                          label="Excluir"
                          title="Excluir preço negociado"
                          confirmLabel="Excluir"
                          hidden={{ priceId: p.ids.join(",") }}
                          description={`${p.brand} · ${p.productName} ${p.litros.join(", ")} L a ${formatPerLiter(p.priceE4)}. A regra é apagada da lista e do histórico do cliente. Pedidos já salvos não mudam.`}
                        />
                      </div>
                    ) : null}
                  </Td>
                </tr>
              ))}
            </Table>
            {canPrices && prods.length ? (
              <div className="mt-4 border-t border-stone-200 pt-4 dark:border-stone-800">
                <h3 className="mb-2 font-semibold">Cadastrar em massa</h3>
                <PriceForm customerId={c.id} products={prods.map((p) => ({ id: p.id, label: `${p.brand} · ${p.name}`, liters: p.variants.map((v) => v.liters) }))} />
              </div>
            ) : null}
            {priceHistory.length ? (
              <details className="mt-4">
                <summary className="cursor-pointer text-sm font-medium">Histórico ({priceHistory.length})</summary>
                <Table head={["Produto", "Litragem", "Tipo", "Preço/L", "Vigência", "Motivo"]}>
                  {priceHistory.map((p) => (
                    <tr key={p.ids.join(",")}>
                      <Td>{p.productName}</Td>
                      <Td>{p.litros.join(", ")} L</Td>
                      <Td>{p.kind === "variant" ? "Exceção" : "Por litro"}</Td>
                      <Td num>{formatPerLiter(p.priceE4)}</Td>
                      <Td>
                        {formatDateTimeBR(p.validFrom)} → {formatDateTimeBR(p.validTo)}
                      </Td>
                      <Td>{p.reason}</Td>
                    </tr>
                  ))}
                </Table>
              </details>
            ) : null}
          </Card>

          <Card title="Interações e visitas">
            {canEdit || can(ctx, "agenda.execute") ? <InteractionForm customerId={c.id} /> : null}
            <ol className="mt-4 space-y-3">
              {d.interactions.map((i) => {
                const visit = (i.data as { visit?: { delivered: string; collected: string; left: string } } | null)?.visit;
                return (
                  <li key={i.id} className="border-l-2 border-brand-300 pl-3 text-sm">
                    <div className="text-xs text-stone-500">
                      {formatDateTimeBR(i.occurredAt)} · {INTERACTION_LABEL[i.kind] ?? i.kind} · {i.userName ?? "—"}
                    </div>
                    <div>{i.summary}</div>
                    {visit ? (
                      <div className="text-xs text-stone-600 dark:text-stone-400">
                        Entregue: {visit.delivered || "—"} · Recolhido: {visit.collected || "—"} · Deixado: {visit.left || "—"}
                      </div>
                    ) : null}
                  </li>
                );
              })}
              {!d.interactions.length ? <li className="text-sm text-stone-500">Nenhuma interação registrada.</li> : null}
            </ol>
          </Card>

          <Card title="Tarefas e lembretes">
            {canEdit ? <TaskForm customerId={c.id} people={people} /> : null}
            <ul className="mt-4 divide-y divide-stone-200 text-sm dark:divide-stone-800">
              {d.tasks.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                  <span className={t.doneAt ? "text-stone-400 line-through" : ""}>
                    {formatDateBR(t.dueDate)} · {t.title} {!t.doneAt && t.dueDate < today ? <Badge tone="red">atrasada</Badge> : null}
                  </span>
                  {!t.doneAt && canEdit ? <ConfirmAction action={completeCrmTaskAction} label="Concluir" variant="secondary" title="Concluir tarefa" hidden={{ taskId: t.id }} /> : null}
                </li>
              ))}
              {!d.tasks.length ? <li className="py-2 text-stone-500">Nenhuma tarefa.</li> : null}
            </ul>
          </Card>
        </div>
      ) : null}

      {mergeCandidates.length > 1 && !c.mergedIntoId ? (
        <Card title="Cadastro duplicado?" className="mt-4">
          <p className="mb-2 text-sm">Mescla este cadastro em outro. Pedidos, preços, interações e saldos passam para o destino; este cadastro fica inativo apontando para o destino. A ação é auditada.</p>
          <ConfirmAction action={mergeCustomersAction} label="Mesclar cadastro" title="Mesclar clientes" requireReason hidden={{ sourceId: c.id }} description={`Origem: ${c.name}. Escolha o cadastro que permanece.`}>
            <SearchSelectField label="Cadastro de destino" name="targetId" required options={mergeCandidates.filter((m) => m.id !== c.id).map((m) => ({ value: m.id, label: m.name, hint: customerHint(m) }))} />
          </ConfirmAction>
        </Card>
      ) : null}
    </>
  );
}
