"use client";

import { ActionForm, SelectField, SubmitButton, TextField } from "@/components/forms";
import { saveExpenseAction, transferAction } from "./actions";

type Opt = { value: string; label: string };

export function TransferForm({ accounts, today }: { accounts: Opt[]; today: string }) {
  return (
    <ActionForm action={transferAction} resetOnSuccess>
      <div className="grid gap-3 sm:grid-cols-5">
        <SelectField label="De" name="fromAccountId" placeholder="Selecione" options={accounts} required />
        <SelectField label="Para" name="toAccountId" placeholder="Selecione" options={accounts} required />
        <TextField label="Valor (R$)" name="amount" inputMode="decimal" required />
        <TextField label="Data" name="occurredOn" type="date" defaultValue={today} required />
        <TextField label="Descrição" name="description" />
      </div>
      <SubmitButton>Transferir</SubmitButton>
    </ActionForm>
  );
}

export function ExpenseForm({ categories, today }: { categories: Opt[]; today: string }) {
  return (
    <ActionForm action={saveExpenseAction} resetOnSuccess>
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Descrição" name="description" required />
        <SelectField label="Categoria" name="categoryId" placeholder="Selecione" options={categories} required />
        <TextField label="Fornecedor" name="supplier" />
        <TextField label="Competência" name="competenceDate" type="date" defaultValue={today} required />
        <TextField label="Vencimento" name="dueDate" type="date" defaultValue={today} required />
        <TextField label="Valor (R$)" name="amount" inputMode="decimal" required />
      </div>
      <TextField label="Observações" name="notes" />
      <SubmitButton>Lançar despesa</SubmitButton>
    </ActionForm>
  );
}
