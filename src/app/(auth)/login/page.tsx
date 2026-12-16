import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm, SubmitButton, TextField } from "@/components/forms";
import { Alert } from "@/components/ui";
import { getCurrentUser } from "@/server/auth/current";
import { demoModeEnabled } from "@/server/auth/provider";
import { DEMO_PASSWORD, DEMO_USERS } from "@/server/seed-users";
import { loginAction } from "../actions";
import { RecoveryRedirect } from "./recovery-redirect";

export const metadata: Metadata = { title: "Entrar" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const next = sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//") && !sp.next.includes("\\") ? sp.next : "";
  if (await getCurrentUser()) redirect(next || "/");
  const demo = demoModeEnabled();
  return (
    <div className="space-y-4">
      <RecoveryRedirect />
      <h2 className="text-lg font-semibold">Entrar</h2>
      {next && sp.ok !== "senha" ? <Alert tone="blue">Entre para continuar. Se a sessão expirou, você volta para a mesma tela.</Alert> : null}
      {sp.ok === "senha" ? <Alert tone="green">Senha definida. Entre com seu e-mail e a nova senha.</Alert> : null}
      {sp.ok === "link" ? (
        <Alert tone="green">Se o e-mail estiver cadastrado, você receberá em instantes um link para criar uma nova senha. Confira também a caixa de spam.</Alert>
      ) : null}
      <ActionForm action={loginAction} idempotent={false}>
        <input type="hidden" name="next" value={next} />
        <TextField label="E-mail" name="email" type="email" autoComplete="username" required autoFocus />
        <TextField label="Senha" name="password" type="password" autoComplete="current-password" required />
        <SubmitButton className="w-full" pendingLabel="Entrando…">
          Entrar
        </SubmitButton>
      </ActionForm>
      <p className="text-center text-sm">
        <Link href="/esqueci-senha" className="font-medium text-brand-300 underline-offset-4 hover:underline">
          Esqueci minha senha
        </Link>
      </p>
      <p className="text-xs text-stone-500">Acesso somente por convite. Não lembra o e-mail cadastrado? Fale com a administração.</p>
      {demo ? (
        <details className="rounded-md border border-dashed border-brand-300 p-3 text-sm">
          <summary className="cursor-pointer font-medium text-brand-800 dark:text-brand-200">Perfis de demonstração (somente ambiente local)</summary>
          <p className="mt-2 text-xs text-stone-600 dark:text-stone-400">
            Senha de todos: <code className="font-mono">{DEMO_PASSWORD}</code> — dados fictícios.
          </p>
          <ul className="mt-2 space-y-1 text-xs">
            {DEMO_USERS.map((u) => (
              <li key={u.email}>
                <span className="font-mono">{u.email}</span> — {u.jobTitle}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
