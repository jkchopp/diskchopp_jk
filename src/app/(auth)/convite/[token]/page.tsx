import type { Metadata } from "next";
import { ActionForm, SubmitButton, TextField } from "@/components/forms";
import { Alert } from "@/components/ui";
import { peekInviteToken } from "@/server/auth/users-repo";
import { acceptInviteAction } from "../../actions";

export const metadata: Metadata = { title: "Definir senha", referrer: "no-referrer" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inv = /^[A-Za-z0-9_-]{20,200}$/.test(token) ? await peekInviteToken(token) : null;
  if (!inv) return <Alert tone="red">Convite inválido, expirado ou já utilizado. Solicite um novo link à administração.</Alert>;
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">{inv.purpose === "reset" ? "Redefinir senha" : "Ativar acesso"}</h2>
      <p className="text-sm text-stone-600 dark:text-stone-400">
        Olá, {inv.name}. Defina a senha de <strong>{inv.email}</strong>.
      </p>
      <ActionForm action={acceptInviteAction} idempotent={false}>
        <input type="hidden" name="token" value={token} />
        <TextField label="Nova senha" name="password" type="password" autoComplete="new-password" required hint="Mínimo de 10 caracteres, com letras e números." />
        <TextField label="Repita a senha" name="confirm" type="password" autoComplete="new-password" required />
        <SubmitButton className="w-full">Salvar senha</SubmitButton>
      </ActionForm>
    </div>
  );
}
