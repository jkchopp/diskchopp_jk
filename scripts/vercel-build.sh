#!/usr/bin/env bash
# Build na Vercel. Somente no ambiente Preview (banco isolado, dados fictícios):
#  1. aplica as migrations versionadas (falha se alguma tabela ficar sem RLS);
#  2. popula com dados fictícios SOMENTE se o banco estiver vazio (PREVIEW_SEED=true);
#  3. convida o administrador se BOOTSTRAP_ADMIN_EMAIL/NAME estiverem definidos.
# Em Production nada disso roda: migrations são aplicadas manualmente (docs/deploy-supabase-vercel.md).
set -euo pipefail
if [ "${VERCEL_ENV:-}" = "preview" ] && [ -n "${MIGRATION_DATABASE_URL:-}${POSTGRES_URL_NON_POOLING:-}${POSTGRES_URL:-}" ]; then
  pnpm db:migrate --env /dev/null
  if [ "${PREVIEW_SEED:-false}" = "true" ]; then
    pnpm db:reset --env /dev/null --if-empty
  fi
  # 3. convida o administrador (idempotente: se o e-mail já existe, não faz nada).
  if [ -n "${BOOTSTRAP_ADMIN_EMAIL:-}" ]; then
    pnpm db:bootstrap --env /dev/null
  fi
fi
pnpm build
