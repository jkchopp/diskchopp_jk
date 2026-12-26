import type { Metadata } from "next";
import { formatTaxId } from "@/domain/tax-id";
import Link from "next/link";
import { formatDateBR, todayISO } from "@/domain/dates";
import { FUNNEL_STAGES, PARTNERSHIP_STAGES } from "@/domain/labels";
import { Badge, FilterBar, FilterField, inputCls, LinkButton, PageHeader, Pagination, Stat, Table, Tabs, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { crmIndicators, funnel, listCustomers, sellerCustomerCounts } from "@/server/services/customers";
import { listSellers } from "@/server/services/sellers";
import { loadCrmPrefs } from "./prefs";

export const metadata: Metadata = { title: "Clientes" };

type SP = { tab?: string; q?: string; stage?: string; status?: string; semretorno?: string; page?: string; view?: string; vendedor?: string };

export default async function CustomersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePageCtx("customers.view");
  const sp = await searchParams;
  const tab = sp.tab === "eventuais" ? "eventuais" : "fixos";
  const kind = tab === "fixos" ? "fixed" : "event";
  const seller = sp.vendedor === "none" || /^[0-9a-f-]{36}$/i.test(sp.vendedor ?? "") ? sp.vendedor : undefined;
  const [list, ind, prefs, sellerList, sellerCounts] = await Promise.all([
    listCustomers(ctx, { kind, q: sp.q?.slice(0, 80), stage: sp.stage || undefined, status: sp.status || undefined, noReturn: sp.semretorno === "1", sellerId: seller, page: Number(sp.page) || 1 }),
    crmIndicators(ctx),
    loadCrmPrefs(ctx),
    listSellers(ctx),
    seller ? sellerCustomerCounts(ctx, seller) : Promise.resolve(null),
  ]);
  const otherTab = tab === "fixos" ? { key: "eventuais", label: "Clientes eventuais", n: sellerCounts?.event ?? 0 } : { key: "fixos", label: "Pontos fixos", n: sellerCounts?.fixed ?? 0 };
  const board = tab === "eventuais" && sp.view === "funil" ? await funnel(ctx) : null;
  const stages = tab === "fixos" ? PARTNERSHIP_STAGES : FUNNEL_STAGES;
  const today = todayISO();
  return (
    <>
      <PageHeader
        title="Clientes"
        subtitle={tab === "fixos" ? `Rotina: contato ${prefs.contactDays}, corte ${prefs.cutoff}, rota ${prefs.routeDay}.` : "Funil de eventos, tarefas integradas à agenda e indicadores."}
        actions={
          can(ctx, "customers.edit") ? (
            <>
              <LinkButton href="/clientes/vendedores">Vendedores</LinkButton>
              <LinkButton href={`/clientes/importar?tipo=${tab}`}>Importar clientes</LinkButton>
              <LinkButton href="/clientes/novo" variant="primary">
                Novo cliente
              </LinkButton>
            </>
          ) : null
        }
      />
      <Tabs base="/clientes" current={tab} tabs={[{ key: "fixos", label: "Pontos fixos" }, { key: "eventuais", label: "Clientes eventuais" }]} />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Sem retorno (contato vencido)" value={ind.noReturn} href={`/clientes?tab=${tab}&semretorno=1`} />
        <Stat label="Follow-ups hoje" value={ind.followupsToday} href="/agenda?view=day" />
        <Stat label="Orçamentos abertos" value={ind.openQuotes} href="/clientes?tab=eventuais&view=funil" />
        <Stat label="Eventos em 14 dias" value={ind.upcomingEvents} href="/agenda?view=month" />
      </div>
      {tab === "eventuais" ? (
        <div className="mb-3 flex gap-2 text-sm">
          <Link href="/clientes?tab=eventuais" aria-current={sp.view !== "funil" ? "page" : undefined} className={sp.view !== "funil" ? "font-semibold" : "text-brand-800 underline dark:text-brand-200"}>
            Lista
          </Link>
          ·
          <Link href="/clientes?tab=eventuais&view=funil" aria-current={sp.view === "funil" ? "page" : undefined} className={sp.view === "funil" ? "font-semibold" : "text-brand-800 underline dark:text-brand-200"}>
            Funil
          </Link>
        </div>
      ) : null}
      {board ? (
        <div className="grid gap-3 overflow-x-auto pb-2 md:grid-cols-4 xl:grid-cols-7">
          {FUNNEL_STAGES.map((st) => {
            const cards = board.filter((b) => (b.stage ?? "new") === st.key);
            return (
              <section key={st.key} className="min-w-48 rounded-2xl border border-stone-200 bg-white p-2 dark:border-white/[0.06] dark:bg-stone-900">
                <h2 className="mb-2 flex justify-between text-xs font-semibold uppercase">
                  {st.label} <span>{cards.length}</span>
                </h2>
                <ul className="space-y-2">
                  {cards.map((c) => (
                    <li key={c.id} className="rounded border border-stone-200 p-2 text-sm dark:border-stone-700">
                      <Link href={`/clientes/${c.id}`} className="font-medium text-brand-800 hover:underline dark:text-brand-200">
                        {c.name}
                      </Link>
                      <div className="text-xs text-stone-500">
                        {c.ownerName ?? "sem responsável"} {c.nextContactDate ? `· ${formatDateBR(c.nextContactDate)}` : ""}
                      </div>
                      {c.nextContactDate && c.nextContactDate < today ? <Badge tone="red">contato vencido</Badge> : null}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      ) : (
        <>
          <FilterBar action="/clientes">
            <input type="hidden" name="tab" value={tab} />
            <FilterField label="Busca">
              <input name="q" type="search" defaultValue={sp.q} placeholder="Nome, documento, telefone" className={inputCls} />
            </FilterField>
            <FilterField label="Etapa">
              <select name="stage" defaultValue={sp.stage ?? ""} className={inputCls}>
                <option value="">Todas</option>
                {stages.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </FilterField>
            <FilterField label="Situação">
              <select name="status" defaultValue={sp.status ?? ""} className={inputCls}>
                <option value="">Todas</option>
                <option value="active">Ativo</option>
                <option value="prospect">Prospecção</option>
                <option value="inactive">Inativo</option>
              </select>
            </FilterField>
            {sellerList.length ? (
              <FilterField label="Vendedor">
                <select name="vendedor" defaultValue={seller ?? ""} className={inputCls}>
                  <option value="">Todos</option>
                  <option value="none">Sem vendedor</option>
                  {sellerList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.active ? s.name : `${s.name} (inativo)`}
                    </option>
                  ))}
                </select>
              </FilterField>
            ) : null}
          </FilterBar>
          {seller && otherTab.n > 0 ? (
            <p className="mb-3 text-sm text-stone-600 dark:text-stone-400">
              Este filtro tem mais {otherTab.n} cliente(s) em{" "}
              <Link href={`/clientes?tab=${otherTab.key}&vendedor=${seller}`} className="font-medium text-brand-800 underline dark:text-brand-200">
                {otherTab.label}
              </Link>
              .
            </p>
          ) : null}
          <Table head={["Cliente", "Contato", "Etapa", "Responsável", "Vendedor", "Próximo contato", "Pedidos em aberto"]} empty={!list.rows.length}>
            {list.rows.map((c) => (
              <tr key={c.id} className="hover:bg-stone-50 dark:hover:bg-stone-800/50">
                <Td>
                  <Link href={`/clientes/${c.id}`} className="font-medium text-brand-800 hover:underline dark:text-brand-200">
                    {c.name}
                  </Link>
                  {c.commercialStatus !== "active" ? <div className="text-xs text-stone-500">{c.commercialStatus === "inactive" ? "Inativo" : "Prospecção"}</div> : null}
                </Td>
                <Td>
                  {c.phone}
                  {c.document ? <div className="text-xs text-stone-500">{formatTaxId(c.document)}</div> : null}
                </Td>
                <Td>{stages.find((s) => s.key === (c.partnershipStage ?? c.funnelStage))?.label ?? "—"}</Td>
                <Td>{c.ownerName ?? "—"}</Td>
                <Td>{c.sellerName ?? "—"}</Td>
                <Td>
                  {formatDateBR(c.nextContactDate)} {c.nextContactDate && c.nextContactDate < today ? <Badge tone="red">vencido</Badge> : null}
                  {c.nextAction ? <div className="text-xs text-stone-500">{c.nextAction}</div> : null}
                </Td>
                <Td num>{c.openOrders}</Td>
              </tr>
            ))}
          </Table>
          <Pagination page={list.page} pageSize={list.pageSize} total={list.total} basePath="/clientes" params={{ ...sp, page: undefined }} />
        </>
      )}
    </>
  );
}
