"use server";

import { parseCents } from "@/domain/money";
import type { ActionResult } from "@/server/errors";
import { cancelExpense, createTransfer, payExpense, saveExpense } from "@/server/services/finance";
import { fd, run } from "../../_lib/action";

type Prev = ActionResult<unknown> | null;
const R = ["/financas", "/dashboard"];

export async function transferAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run(
    (ctx) => createTransfer(ctx, { fromAccountId: f.str("fromAccountId"), toAccountId: f.str("toAccountId"), amountCents: parseCents(f.str("amount")) ?? 0, occurredOn: f.str("occurredOn"), description: f.str("description"), idempotencyKey: f.opt("idempotencyKey") }),
    { revalidate: R, message: "Transferência registrada (não afeta receita nem despesa)." },
  );
}

export async function saveExpenseAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run(
    (ctx) =>
      saveExpense(ctx, {
        id: f.opt("id"),
        description: f.str("description"),
        categoryId: f.str("categoryId"),
        supplier: f.str("supplier"),
        competenceDate: f.str("competenceDate"),
        dueDate: f.str("dueDate"),
        amountCents: parseCents(f.str("amount")) ?? 0,
        notes: f.str("notes"),
      }),
    { revalidate: R, message: "Despesa salva." },
  );
}

export async function payExpenseAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => payExpense(ctx, { expenseId: f.str("expenseId"), paidOn: f.str("paidOn"), accountId: f.str("accountId"), idempotencyKey: f.opt("idempotencyKey") }), { revalidate: R, message: "Despesa baixada." });
}

export async function cancelExpenseAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => cancelExpense(ctx, f.str("expenseId"), f.str("reason")), { revalidate: R, message: "Despesa cancelada." });
}
