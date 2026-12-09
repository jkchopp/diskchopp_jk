import { redirect } from "next/navigation";
import { ActionForm, SubmitButton, TextField } from "@/components/forms";
import { authProviderKind } from "@/server/auth/provider";
import { setPasswordAction } from "./actions";

export const metadata = { title: "Definir senha" };

/** Supabase: após o link de convite/recuperação (/auth/callback). */
export default function SetPasswordPage() {
  if (authProviderKind() !== "supabase") redirect("/login");
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">Definir senha</h2>
      <ActionForm action={setPasswordAction} idempotent={false}>
        <TextField label="Nova senha" name="password" type="password" autoComplete="new-password" required hint="Mínimo de 10 caracteres, com letras e números." />
        <TextField label="Repita a senha" name="confirm" type="password" autoComplete="new-password" required />
        <SubmitButton className="w-full">Salvar</SubmitButton>
      </ActionForm>
    </div>
  );
}
