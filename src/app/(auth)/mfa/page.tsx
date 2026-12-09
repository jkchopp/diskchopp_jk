import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm, SubmitButton, TextField } from "@/components/forms";
import { Alert } from "@/components/ui";
import { authProviderKind } from "@/server/auth/provider";
import { verifyMfaAction } from "./actions";

export const metadata: Metadata = { title: "Verificação em duas etapas" };

/** MFA (TOTP) obrigatório para perfis privilegiados em produção (Supabase Auth). */
export default async function MfaPage() {
  if (authProviderKind() !== "supabase") redirect("/");
  const { mfaStatus, mfaEnroll } = await import("@/server/auth/supabase");
  const status = await mfaStatus();
  const enroll = status.hasFactor ? null : await mfaEnroll();
  const factorId = status.factorId ?? enroll!.factorId;
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">Verificação em duas etapas</h2>
      {enroll ? (
        <>
          <p className="text-sm">Seu perfil exige um aplicativo autenticador (Google Authenticator, Microsoft Authenticator, 1Password…). Leia o QR code e digite o código gerado.</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enroll.qr} alt="QR code para o aplicativo autenticador" width={180} height={180} className="mx-auto rounded bg-white p-2" />
          <p className="text-center text-xs break-all text-stone-500">
            Chave manual: <code className="font-mono">{enroll.secret}</code>
          </p>
        </>
      ) : (
        <p className="text-sm">Digite o código de 6 dígitos do seu aplicativo autenticador.</p>
      )}
      <ActionForm action={verifyMfaAction} idempotent={false}>
        <input type="hidden" name="factorId" value={factorId} />
        <TextField label="Código" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required autoFocus />
        <SubmitButton className="w-full">Verificar</SubmitButton>
      </ActionForm>
      <Alert tone="blue">Perdeu o aparelho? Peça à administração a recuperação do segundo fator; sua identidade será conferida antes da liberação.</Alert>
    </div>
  );
}
