# Operação: validação, backup, restauração e rollback

## Comandos de validação

| Comando | O que verifica |
|---|---|
| `pnpm lint` | ESLint (inclui regras de hooks do React) |
| `pnpm typecheck` | TypeScript estrito (`tsc --noEmit`) |
| `pnpm test:unit` | Regras puras de domínio: preço, margem, totais, consignação, crédito, rotas, datas, dinheiro |
| `pnpm test:integration` | Serviços contra PostgreSQL real com RLS (`diskchopp_test`, `.env.test`): cenários da seção 14, permissões, idempotência, relatórios |
| `pnpm test` | Unitários e integração |
| `pnpm build` | Build de produção do Next.js |
| `pnpm test:e2e` | Playwright no navegador (desktop e celular). Requer `pnpm db:reset` e servidor em `:3000`, que é iniciado automaticamente se não estiver rodando |
| `pnpm validate` | Lint, typecheck, testes e build em sequência |

Os testes de integração recriam o schema do banco `diskchopp_test` (migrations + seed) a cada execução; basta `pnpm db:setup` uma vez.

Para rodar o e2e contra um preview, use `E2E_BASE_URL=https://<preview> pnpm test:e2e`. Os testes usam os perfis de demonstração, então só funcionam em ambiente com `AUTH_PROVIDER=local` e `DEMO_MODE=true`.

## Migrations

- Migrations versionadas em `db/migrations`, geradas por `pnpm db:generate`. `0001_security.sql` contém papéis, funções, RLS e grants.
- `pnpm db:migrate` aplica as pendentes com `MIGRATION_DATABASE_URL`, o dono do schema. Ao final, **falha se alguma tabela do schema `app` estiver sem RLS**.
- Regra de mudança: só migrations **aditivas e compatíveis com a versão anterior** do código (expandir → migrar dados → contrair em release posterior). Assim o rollback do código não exige rollback do banco.

## Backup

**Local:**

```bash
pg_dump -Fc -n app -n drizzle "$MIGRATION_DATABASE_URL" > backup-$(date +%F).dump
```

**Supabase:**
- No plano pago há backups diários automáticos, com PITR opcional (*Database → Backups*).
- Antes de cada migration em produção, gere também um dump lógico com o comando acima, usando a connection string **direta** (porta 5432, não o pooler).
- Guarde os dumps fora do repositório, criptografados e com acesso restrito. Eles contêm dados pessoais.

## Restauração

```bash
# Em um banco vazio (ou após DROP SCHEMA app, drizzle CASCADE):
pg_restore --no-owner --role=<dono_do_schema> -d "$MIGRATION_DATABASE_URL" backup.dump
pnpm db:migrate        # garante funções/políticas e confere o RLS
```

Teste a restauração periodicamente em um projeto de homologação, nunca direto em produção.

## Rollback

| Situação | Ação |
|---|---|
| Deploy com defeito (código) | Vercel → *Deployments* → deploy anterior → **Instant Rollback** (ou `vercel rollback`). As migrations aditivas continuam compatíveis |
| Migration com defeito ainda não usada | Escrever uma migration corretiva nova. Não editar migrations já aplicadas |
| Dados corrompidos | Restaurar via PITR/backup em projeto separado, comparar e reaplicar só o necessário. Registrar na auditoria |

## Auditoria e segredos

- Ações sensíveis vão para `app.audit_log`, visível em *Configurações → Auditoria* com `audit.view`. Exemplos:
  - preço abaixo da margem;
  - recálculo;
  - estorno;
  - alteração de perfil;
  - exportação;
  - mesclagem.
- O log não registra senhas, tokens, chaves nem dados de cartão.
- `SUPABASE_SECRET_KEY` (service role) só existe em variáveis de ambiente do servidor. Nunca use o prefixo `NEXT_PUBLIC_`, nunca a coloque no Git, em PDFs ou em logs.
