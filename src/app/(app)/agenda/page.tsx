import type { Metadata } from "next";
import Link from "next/link";
import { addDays, formatDateBR, isISODate, monthRange, todayISO, weekdayOf, WEEKDAYS_PT } from "@/domain/dates";
import { TASK_KIND_LABEL, TASK_STATUS_LABEL, type TaskKind, type TaskStatus } from "@/domain/labels";
import { ConfirmAction } from "@/components/forms";
import { Badge, Card, FilterBar, FilterField, inputCls, LinkButton, PageHeader } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { listDrivers, listTasks } from "@/server/services/agenda";
import { allCustomerOptions, customerHint } from "@/server/services/customers";
import { qs } from "../../_lib/period";
import { cancelTaskAction } from "./actions";
import { CompleteTask, TaskForm } from "./forms";

export const metadata: Metadata = { title: "Agenda" };

type SP = { view?: string; date?: string; who?: string; kind?: string; status?: string; city?: string };
const STATUS_TONE: Record<TaskStatus, "neutral" | "blue" | "green" | "red" | "amber"> = { planned: "neutral", in_progress: "blue", done: "green", failed: "red", cancelled: "neutral" };

export default async function AgendaPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePageCtx(["agenda.view", "agenda.execute"]);
  const sp = await searchParams;
  const view = sp.view === "week" || sp.view === "month" ? sp.view : "day";
  const date = sp.date && isISODate(sp.date) ? sp.date : todayISO();
  let from = date;
  let to = date;
  if (view === "week") {
    from = addDays(date, -((weekdayOf(date) + 6) % 7));
    to = addDays(from, 6);
  } else if (view === "month") {
    const [y, m] = date.split("-").map(Number);
    ({ from, to } = monthRange(y, m));
  }
  const full = can(ctx, "agenda.view");
  const kind = sp.kind && sp.kind in TASK_KIND_LABEL ? sp.kind : undefined;
  const status = sp.status && sp.status in TASK_STATUS_LABEL ? sp.status : undefined;
  const [rows, people, custs] = await Promise.all([
    listTasks(ctx, { from, to, assignedTo: full ? sp.who || undefined : undefined, kind, status, city: sp.city?.slice(0, 60) || undefined }),
    full ? listDrivers(ctx) : Promise.resolve([]),
    can(ctx, "agenda.edit") ? allCustomerOptions(ctx) : Promise.resolve([]),
  ]);
  const step = view === "day" ? 1 : view === "week" ? 7 : 0;
  const prev = step ? addDays(date, -step) : addDays(from, -1);
  const next = step ? addDays(date, step) : addDays(to, 1);
  const base = { view, who: sp.who, kind, status, city: sp.city };
  const canEdit = can(ctx, "agenda.edit");

  const TaskCard = ({ r, compact }: { r: (typeof rows)[number]; compact?: boolean }) => {
    const t = r.t;
    const a = (t.address ?? {}) as { street?: string; number?: string; city?: string; lat?: number | null };
    const mine = t.assignedTo === ctx.user.id;
    return (
      <div className={`rounded border p-2 text-sm ${t.status === "done" ? "border-green-300 opacity-70" : t.status === "failed" ? "border-red-300" : "border-stone-200 dark:border-stone-700"}`}>
        <div className="flex flex-wrap items-center gap-1">
          <Badge tone="amber">{TASK_KIND_LABEL[t.kind as TaskKind] ?? t.kind}</Badge>
          {t.windowStart ? (
            <span className="text-xs tabular">
              {t.windowStart.slice(0, 5)}
              {t.windowEnd ? `–${t.windowEnd.slice(0, 5)}` : ""}
            </span>
          ) : null}
          {t.status !== "planned" ? <Badge tone={STATUS_TONE[t.status as TaskStatus]}>{TASK_STATUS_LABEL[t.status as TaskStatus]}</Badge> : null}
        </div>
        <div className="font-medium">{t.title}</div>
        {!compact ? (
          <>
            <div className="text-xs text-stone-600 dark:text-stone-400">
              {r.customerName ? (
                <Link href={`/clientes/${t.customerId}`} className="underline">
                  {r.customerName}
                </Link>
              ) : null}
              {r.orderNumber ? (
                <>
                  {" "}
                  ·{" "}
                  <Link href={`/pedidos/${t.orderId}`} className="underline">
                    #{r.orderNumber}
                  </Link>
                </>
              ) : null}{" "}
              · {r.assignedName ?? <span className="text-red-700">sem responsável</span>}
            </div>
            <div className="text-xs">{a.street ? `${a.street}, ${a.number ?? "s/n"} — ${a.city ?? ""}` : <Badge tone="amber">endereço pendente</Badge>}</div>
            {t.resultNotes ? <div className="text-xs italic">{t.resultNotes}</div> : null}
            {t.status === "planned" || t.status === "in_progress" ? (
              <div className="mt-2 flex flex-wrap gap-1">
                {mine || canEdit ? <CompleteTask id={t.id} visit={t.kind === "visit"} /> : null}
                {canEdit ? <ConfirmAction action={cancelTaskAction} label="Cancelar" variant="ghost" title="Cancelar tarefa" requireReason hidden={{ id: t.id }} description={t.orderId ? "Tarefa vinculada a pedido: o pedido permanece; ajuste o compromisso se necessário." : undefined} /> : null}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    );
  };

  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);

  return (
    <>
      <PageHeader
        title="Agenda"
        subtitle={full ? "Entregas, recolhas, instalações, serviços, visitas e follow-ups gerados pelos pedidos e pelo CRM." : "Suas tarefas."}
        actions={
          <>
            {full ? <LinkButton href={`/agenda/rotas?date=${date}`}>Rotas do dia</LinkButton> : null}
            <LinkButton href={`/agenda/motorista?date=${date}`} variant="primary">
              Visão do entregador
            </LinkButton>
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <nav className="flex gap-1" aria-label="Visualização">
          {(["day", "week", "month"] as const).map((v) => (
            <Link key={v} href={`/agenda${qs({ ...base, view: v, date })}`} aria-current={view === v ? "page" : undefined} className={`rounded px-3 py-1 text-sm ${view === v ? "bg-brand-700 text-white" : "border border-stone-300 dark:border-stone-700"}`}>
              {v === "day" ? "Dia" : v === "week" ? "Semana" : "Mês"}
            </Link>
          ))}
        </nav>
        <Link href={`/agenda${qs({ ...base, date: prev })}`} className="px-2 text-lg" aria-label="Anterior">
          ‹
        </Link>
        <span className="font-semibold">{view === "day" ? `${WEEKDAYS_PT[weekdayOf(date)]}, ${formatDateBR(date)}` : `${formatDateBR(from)} – ${formatDateBR(to)}`}</span>
        <Link href={`/agenda${qs({ ...base, date: next })}`} className="px-2 text-lg" aria-label="Próximo">
          ›
        </Link>
        <Link href={`/agenda${qs({ ...base, date: todayISO() })}`} className="text-sm underline">
          Hoje
        </Link>
      </div>
      <FilterBar action="/agenda">
        <input type="hidden" name="view" value={view} />
        <input type="hidden" name="date" value={date} />
        {full ? (
          <FilterField label="Responsável">
            <select name="who" defaultValue={sp.who ?? ""} className={inputCls}>
              <option value="">Todos</option>
              <option value="none">Sem responsável</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </FilterField>
        ) : null}
        <FilterField label="Tipo">
          <select name="kind" defaultValue={kind ?? ""} className={inputCls}>
            <option value="">Todos</option>
            {Object.entries(TASK_KIND_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Status">
          <select name="status" defaultValue={status ?? ""} className={inputCls}>
            <option value="">Ativas</option>
            {Object.entries(TASK_STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Cidade">
          <input name="city" defaultValue={sp.city} className={inputCls} />
        </FilterField>
      </FilterBar>

      {view === "day" ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[...new Set(rows.map((r) => r.assignedName ?? "Sem responsável"))].map((who) => (
            <section key={who}>
              <h2 className="mb-2 font-semibold">{who}</h2>
              <div className="space-y-2">
                {rows
                  .filter((r) => (r.assignedName ?? "Sem responsável") === who)
                  .map((r) => (
                    <TaskCard key={r.t.id} r={r} />
                  ))}
              </div>
            </section>
          ))}
          {!rows.length ? <p className="text-stone-500">Nenhuma tarefa no dia.</p> : null}
        </div>
      ) : view === "week" ? (
        <div className="grid gap-2 overflow-x-auto md:grid-cols-7">
          {days.map((d) => (
            <section key={d} className={`min-w-40 rounded border p-2 ${d === todayISO() ? "border-brand-500" : "border-stone-200 dark:border-stone-800"}`}>
              <h2 className="mb-1 text-xs font-semibold uppercase">
                <Link href={`/agenda${qs({ ...base, view: "day", date: d })}`} className="hover:underline">
                  {WEEKDAYS_PT[weekdayOf(d)].slice(0, 3)} {formatDateBR(d).slice(0, 5)}
                </Link>
              </h2>
              <div className="space-y-1">
                {rows
                  .filter((r) => r.t.scheduledDate === d)
                  .map((r) => (
                    <TaskCard key={r.t.id} r={r} compact />
                  ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-7 gap-1 text-xs">
          {["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map((w) => (
            <div key={w} className="p-1 text-center font-semibold">
              {w}
            </div>
          ))}
          {Array.from({ length: (weekdayOf(from) + 6) % 7 }).map((_, i) => (
            <div key={`b${i}`} />
          ))}
          {days.map((d) => {
            const list = rows.filter((r) => r.t.scheduledDate === d);
            return (
              <Link key={d} href={`/agenda${qs({ ...base, view: "day", date: d })}`} className={`min-h-20 rounded border p-1 hover:bg-stone-50 dark:hover:bg-stone-800 ${d === todayISO() ? "border-brand-500" : "border-stone-200 dark:border-stone-800"}`}>
                <div className="font-semibold">{Number(d.slice(8))}</div>
                {list.slice(0, 3).map((r) => (
                  <div key={r.t.id} className="truncate">
                    {TASK_KIND_LABEL[r.t.kind as TaskKind]}: {r.customerName ?? r.t.title}
                  </div>
                ))}
                {list.length > 3 ? <div className="text-stone-500">+{list.length - 3}</div> : null}
              </Link>
            );
          })}
        </div>
      )}

      {canEdit ? (
        <Card title="Nova tarefa" className="mt-6">
          <TaskForm date={date} people={people.map((p) => ({ value: p.id, label: p.name }))} customers={custs.map((c) => ({ value: c.id, label: c.name, hint: customerHint(c) }))} />
        </Card>
      ) : null}
    </>
  );
}
