import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, SubmitButton, TextField } from "@/components/forms";
import { forgotPasswordAction } from "../actions";

export const metadata: Metadata = { title: "Esqueci minha senha" };

export default function ForgotPasswordPage() {
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">Esqueci minha senha</h2>
      <p className="text-sm text-stone-300">Informe o e-mail cadastrado. Enviaremos um link para você criar uma nova senha.</p>
      <ActionForm action={forgotPasswordAction} idempotent={false}>
        <TextField label="E-mail" name="email" type="email" autoComplete="username" required autoFocus />
        <SubmitButton className="w-full" pendingLabel="Enviando…">
          Enviar link
        </SubmitButton>
      </ActionForm>
      <p className="text-center text-sm">
        <Link href="/login" className="font-medium text-brand-300 underline-offset-4 hover:underline">
          Voltar para o login
        </Link>
      </p>
    </div>
  );
}
