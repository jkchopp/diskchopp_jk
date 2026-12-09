import type { Metadata } from "next";
import { formatDateBR, todayISO } from "@/domain/dates";
import { formatBRL } from "@/domain/money";
import { ConfirmAction, SelectField, TextField } from "@/components/forms";
import { Badge, Card, FilterBar, FilterField, inputCls, Money, PageHeader, Pagination, Table, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can } from "@/server/context";
import { listExpenses } from "@/server/services/finance";
import { listAccounts, listCategories } from "@/server/services/settings";
import { periodFrom } from "../../../_lib/period";
import { cancelExpenseAction, payExpenseAction } from "../actions";
import { ExpenseForm } from "../forms";

export const metadata: Metadata = { title: "Despesas" };

type SP = { from?: string; to?: string; base?: string; status?: string; category?: string; page?: string };
const STATUS: Record<string, string> = { open: "Em aberto", paid: "Paga", cancelled: "Cancelada" };

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePageCtx("finance.view");
  const sp = await searchParams;
  const p = periodFrom(sp);
  const base = (["due", "competence", "paid"].includes(sp.base ?? "") ? sp.base : "competence") as "due" | "competence" | "paid";
  const status = sp.status && sp.status in STATUS ? sp.status : undefined;
  const categoryId = sp.category && /^[0-9a-f-]{36}$/i.test(sp.category) ? sp.category : undefined;
  const [res, cats, accounts] = await Promise.all([listExpenses(ctx, { ...p, dateBase: base, status, categoryId, page: Number(sp.page) || 1 }), listCategories(ctx), listAccounts(ctx)]);
  const canEdit = can(ctx, "finance.edit");
  const today = todayISO();
  const expenseCats = cats.filter((c) => c.kind === "expense" && c.active);
  return (
    <>
      <PageHeader title="Despesas" subtitle="Lançamento por competência e vencimento; a baixa gera a saída de caixa na conta escolhida." />
      {canEdit ? (
        <Card title="Nova despesa" className="mb-4">
          <ExpenseForm today={today} categories={expenseCats.map((c) => ({ value: c.id, label: c.name }))} />
        </Card>
      ) : null}
      <FilterBar action="/financas/despesas">
        <FilterField label="Base de data">
          <select name="base" defaultValue={base} className={inputCls}>
            <option value="competence">Competência</option>
            <option value="due">Vencimento</option>
            <option value="paid">Pagamento</option>
          </select>
        </FilterField>
        <FilterField label="De">
          <input type="date" name="from" defaultValue={p.from} className={inputCls} />
        </FilterField>
        <FilterField label="Até">
          <input type="date" name="to" defaultValue={p.to} className={inputCls} />
        </FilterField>
        <FilterField label="Situação">
          <select name="status" defaultValue={status ?? ""} className={inputCls}>
            <option value="">Todas</option>
            {Object.entries(STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Categoria">
          <select name="category" defaultValue={categoryId ?? ""} className={inputCls}>
            <option value="">Todas</option>
            {expenseCats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </FilterField>
      </FilterBar>
      <Table
        head={["Competência", "Vencimento", "Descrição", "Categoria", "Situação", "Valor", ""]}
        empty={!res.rows.length}
        foot={
          <tr className="font-semibold">
            <Td colSpan={5}>Total (exceto canceladas)</Td>
            <Td num>{formatBRL(res.amountCents)}</Td>
            <Td />
          </tr>
        }
      >
        {res.rows.map((r) => (
          <tr key={r.e.id}>
            <Td>{formatDateBR(r.e.competenceDate)}</Td>
            <Td>
              {formatDateBR(r.e.dueDate)} {r.e.status === "open" && r.e.dueDate < today ? <Badge tone="red">vencida</Badge> : null}
            </Td>
            <Td>
              {r.e.description}
              {r.e.supplier ? <div className="text-xs text-stone-500">{r.e.supplier}</div> : null}
            </Td>
            <Td>{r.categoryName}</Td>
            <Td>
              <Badge tone={r.e.status === "paid" ? "green" : r.e.status === "cancelled" ? "neutral" : "amber"}>{STATUS[r.e.status]}</Badge>
              {r.e.status === "paid" ? <div className="text-xs text-stone-500">{formatDateBR(r.e.paidOn)} · {r.accountName}</div> : null}
            </Td>
            <Td num>
              <Money cents={r.e.amountCents} />
            </Td>
            <Td>
              {canEdit && r.e.status === "open" ? (
                <div className="flex gap-1">
                  <ConfirmAction action={payExpenseAction} label="Baixar" variant="secondary" title="Baixar despesa" hidden={{ expenseId: r.e.id }} description={`${r.e.description} · ${formatBRL(r.e.amountCents)}`}>
                    <TextField label="Data do pagamento" name="paidOn" type="date" defaultValue={today} required />
                    <SelectField label="Conta" name="accountId" options={accounts.filter((a) => a.active).map((a) => ({ value: a.id, label: a.name }))} />
                  </ConfirmAction>
                  <ConfirmAction action={cancelExpenseAction} label="Cancelar" title="Cancelar despesa" requireReason hidden={{ expenseId: r.e.id }} />
                </div>
              ) : null}
            </Td>
          </tr>
        ))}
      </Table>
      <Pagination page={res.page} pageSize={res.pageSize} total={res.total} basePath="/financas/despesas" params={{ from: p.from, to: p.to, base, status, category: categoryId }} />
    </>
  );
}
