/** Erros de aplicação com mensagens seguras para o usuário. */

export class AppError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
  }
}

export class AuthRequiredError extends AppError {
  constructor(message = "Sessão expirada. Entre novamente.") {
    super(message, 401, "auth_required");
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Você não tem permissão para esta ação.") {
    super(message, 403, "forbidden");
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Registro não encontrado.") {
    super(message, 404, "not_found");
  }
}

export class ValidationError extends AppError {
  constructor(message: string, fieldErrors?: Record<string, string>) {
    super(message, 422, "validation", fieldErrors);
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(message, 409, "conflict");
  }
}

export type ActionResult<T = undefined> =
  | { ok: true; data: T; message?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string>; code?: string };

const PG_MESSAGES: Record<string, string> = {
  "23505": "Registro duplicado: já existe um cadastro com estes dados.",
  "23P01": "Conflito de reserva: o equipamento já está reservado neste período.",
  "23514": "Operação viola uma regra de integridade (quantidades ou valores inválidos).",
  "23503": "Registro vinculado não encontrado ou em uso.",
  "42501": "Acesso negado pelas políticas de dados.",
  "40001": "Conflito de concorrência. Tente novamente.",
};

/** Converte qualquer erro em resposta segura, sem expor detalhes internos. */
export function toActionError(err: unknown): { ok: false; error: string; fieldErrors?: Record<string, string>; code?: string } {
  if (err instanceof AppError) return { ok: false, error: err.message, fieldErrors: err.fieldErrors, code: err.code };
  const e = err as { code?: string; cause?: { code?: string }; constraint?: string };
  const code = e?.code ?? e?.cause?.code;
  if (code && PG_MESSAGES[code]) return { ok: false, error: PG_MESSAGES[code] };
  if (process.env.NODE_ENV !== "test") console.error("[diskchopp] erro inesperado:", (err as Error)?.message);
  return { ok: false, error: "Não foi possível concluir a operação. Tente novamente." };
}

export function pgErrorCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
}
