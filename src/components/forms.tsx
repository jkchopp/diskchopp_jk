"use client";

import { useRouter } from "next/navigation";
import { createContext, useActionState, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionResult } from "@/server/errors";
import { Alert, btnCls, cx, inputCls, type BtnVariant } from "./ui";

type FormAction = (prev: ActionResult<unknown> | null, form: FormData) => Promise<ActionResult<unknown>>;

const ErrorsCtx = createContext<Record<string, string>>({});

/**
 * Formulário ligado a uma Server Action: estado pendente (bloqueia duplo clique),
 * chave de idempotência por montagem, mensagens e erros por campo.
 */
export function ActionForm({
  action,
  children,
  className,
  onSuccess,
  redirectTo,
  resetOnSuccess,
  idempotent = true,
}: {
  action: FormAction;
  children: ReactNode;
  className?: string;
  onSuccess?: (data: unknown) => void;
  redirectTo?: string | ((data: unknown) => string);
  resetOnSuccess?: boolean;
  idempotent?: boolean;
}) {
  const [state, formAction] = useActionState(action, null);
  // Chave de idempotência por montagem + nº de sucessos: nova chave após cada envio bem-sucedido.
  const [base] = useState(() => crypto.randomUUID());
  const [seen, setSeen] = useState(state);
  const [successes, setSuccesses] = useState(0);
  if (state !== seen) {
    setSeen(state);
    if (state?.ok) setSuccesses((n) => n + 1);
  }
  const key = `${base}.${successes}`;
  const ref = useRef<HTMLFormElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (!state) return;
    if (state.ok) {
      if (resetOnSuccess) ref.current?.reset();
      onSuccess?.(state.data);
      if (redirectTo) router.push(typeof redirectTo === "function" ? redirectTo(state.data) : redirectTo);
      else router.refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <ErrorsCtx.Provider value={(state && !state.ok && state.fieldErrors) || {}}>
      <form ref={ref} action={formAction} className={cx("space-y-3", className)} noValidate>
        {idempotent ? <input type="hidden" name="idempotencyKey" value={key} /> : null}
        {state && !state.ok ? (
          <Alert tone="red">
            {state.error}
            {state.code === "auth_required" ? (
              <>
                {" "}
                <a href={`/login?next=${encodeURIComponent(typeof location === "undefined" ? "/" : location.pathname)}`} className="font-semibold underline">
                  Entrar novamente
                </a>
              </>
            ) : null}
          </Alert>
        ) : null}
        {state && state.ok && state.message ? <Alert tone="green">{state.message}</Alert> : null}
        {children}
      </form>
    </ErrorsCtx.Provider>
  );
}

export function useFieldError(name: string) {
  return useContext(ErrorsCtx)[name];
}

export function Field({ label, name, hint, children, className }: { label: string; name: string; hint?: ReactNode; children: (p: { id: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode; className?: string }) {
  const id = useId();
  const err = useFieldError(name);
  const describedBy = err ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div className={cx("flex flex-col gap-1", className)}>
      <label htmlFor={id} className="text-sm font-medium text-stone-700 dark:text-stone-300">
        {label}
      </label>
      {children({ id, "aria-invalid": Boolean(err), "aria-describedby": describedBy })}
      {err ? (
        <p id={`${id}-err`} className="text-xs text-red-700 dark:text-red-400">
          {err}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-stone-500 dark:text-stone-400">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({ label, name, hint, className, ...rest }: { label: string; name: string; hint?: ReactNode; className?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field label={label} name={name} hint={hint} className={className}>
      {(a) => <input name={name} className={inputCls} {...a} {...rest} />}
    </Field>
  );
}

export function TextArea({ label, name, hint, className, ...rest }: { label: string; name: string; hint?: ReactNode; className?: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Field label={label} name={name} hint={hint} className={className}>
      {(a) => <textarea name={name} rows={3} className={inputCls} {...a} {...rest} />}
    </Field>
  );
}

export function SelectField({
  label,
  name,
  options,
  hint,
  className,
  placeholder,
  ...rest
}: { label: string; name: string; options: { value: string; label: string }[]; hint?: ReactNode; className?: string; placeholder?: string } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Field label={label} name={name} hint={hint} className={className}>
      {(a) => (
        <select name={name} className={inputCls} {...a} {...rest}>
          {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function Checkbox({ label, name, defaultChecked, value }: { label: string; name: string; defaultChecked?: boolean; value?: string }) {
  return (
    <label className="inline-flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} value={value} defaultChecked={defaultChecked} className="size-4 rounded-md border-stone-300 accent-brand-600" />
      {label}
    </label>
  );
}

export function SubmitButton({ children, variant = "primary", className, pendingLabel = "Salvando…", name, value }: { children: ReactNode; variant?: BtnVariant; className?: string; pendingLabel?: string; name?: string; value?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={btnCls(variant, className)} name={name} value={value}>
      {pending ? pendingLabel : children}
    </button>
  );
}

/**
 * Ação crítica com confirmação explícita (e motivo, quando exigido).
 * Os campos ocultos acompanham o envio; o diálogo é acessível por teclado.
 */
export function ConfirmAction({
  action,
  label,
  title,
  description,
  hidden = {},
  requireReason,
  reasonLabel = "Motivo",
  variant = "danger",
  confirmLabel = "Confirmar",
  children,
  redirectTo,
}: {
  action: FormAction;
  label: ReactNode;
  title: string;
  description?: ReactNode;
  hidden?: Record<string, string>;
  requireReason?: boolean;
  reasonLabel?: string;
  variant?: BtnVariant;
  confirmLabel?: string;
  children?: ReactNode;
  redirectTo?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className={btnCls(variant)} onClick={() => ref.current?.showModal()}>
        {label}
      </button>
      <dialog ref={ref} className="m-auto max-h-[calc(100dvh-2rem)] w-[min(32rem,92vw)] overflow-y-auto overscroll-contain rounded-3xl border border-stone-200 bg-white p-0 text-stone-900 shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-sm dark:border-white/10 dark:bg-stone-900 dark:text-stone-100" aria-label={title}>
        <ActionForm action={action} className="p-6" onSuccess={() => ref.current?.close()} redirectTo={redirectTo}>
          <h2 className="text-lg font-semibold">{title}</h2>
          {description ? <div className="text-sm text-stone-600 dark:text-stone-300">{description}</div> : null}
          {Object.entries(hidden).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          {children}
          {requireReason ? <TextArea label={reasonLabel} name="reason" required minLength={3} /> : null}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className={btnCls("secondary")} onClick={() => ref.current?.close()}>
              Voltar
            </button>
            <SubmitButton variant={variant} pendingLabel="Processando…">
              {confirmLabel}
            </SubmitButton>
          </div>
        </ActionForm>
      </dialog>
    </>
  );
}

export function CopyButton({ value, label = "Copiar" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={btnCls("secondary")}
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? "Copiado!" : label}
    </button>
  );
}
