# Supabase + Vercel: preview isolado e produção

Princípios:

- **Ambientes isolados.** Preview e produção usam projetos Supabase **diferentes**, cada um com banco, chaves e usuários próprios. Preview nunca aponta para o banco de produção.
- **Dados fictícios em preview.** Preview recebe `pnpm db:reset` (seed fictício). Produção recebe apenas `pnpm db:bootstrap`, sem dados de demonstração. O seed é bloqueado quando `NODE_ENV` ou `VERCEL_ENV` vale `production`.
- **Sem perfis de demonstração fora do modo local.** Preview e produção usam `AUTH_PROVIDER=supabase` e `DEMO_MODE=false`.
- **Segredos só no servidor.**
  - `SUPABASE_SECRET_KEY` e as URLs do banco ficam apenas nas variáveis de ambiente da Vercel, nos ambientes certos.
  - O navegador recebe somente `NEXT_PUBLIC_SUPABASE_URL` e a chave **publishable**.

## 1. Criar os projetos Supabase

Crie `diskchopp-preview` e, depois da homologação, `diskchopp-prod`, na região `sa-east-1` (São Paulo).

Em cada projeto:

1. **Authentication → Sign In / Providers**
   - Email habilitado.
   - **Desative "Allow new users to sign up"**: o acesso é só por convite.
2. **Authentication → Multi-Factor**: habilite **TOTP**.
3. **Authentication → URL Configuration**
   - *Site URL*: a URL do ambiente.
   - *Redirect URLs*: `https://<url-do-ambiente>/auth/callback`.
   - No preview, inclua também o padrão das URLs de preview da Vercel, por exemplo `https://*-<time>.vercel.app/auth/callback`.
4. **Authentication → Emails**
   - Personalize em pt-BR os modelos *Invite* e *Reset password*.
   - Os links apontam para `{{ .RedirectTo }}`, que o app já envia como `/auth/callback?next=/definir-senha`.
   - Em produção, configure SMTP próprio; o SMTP padrão do Supabase tem limite baixo.
5. **Project Settings → API Keys**: copie a chave *publishable* e a *secret*. Guarde a secret apenas na Vercel.
6. **Connect**: copie duas strings de conexão:
   - **Transaction pooler** (porta 6543): vira `DATABASE_URL`.
   - **Direct** ou **Session pooler** (porta 5432): vira `MIGRATION_DATABASE_URL`.

## 2. Migrations e dados

Rode da sua máquina ou do CI, com um arquivo `.env.preview` **fora do Git** (`.env*` já está no `.gitignore`):

```bash
# Preview: schema + RLS + dados fictícios + administrador real convidado
pnpm db:migrate  --env .env.preview      # confere que toda tabela tem RLS
pnpm db:reset    --env .env.preview      # SOMENTE preview: recria o schema e popula com dados fictícios
BOOTSTRAP_ADMIN_EMAIL=... BOOTSTRAP_ADMIN_NAME="..." pnpm db:bootstrap --env .env.preview

# Produção (após homologação): schema + RLS + base mínima + 1º administrador
pnpm db:migrate  --env .env.production
BOOTSTRAP_ADMIN_EMAIL=... BOOTSTRAP_ADMIN_NAME="..." pnpm db:bootstrap --env .env.production
```

O que essas etapas criam e garantem:

- A migration `0001_security.sql`:
  - cria o papel `diskchopp_app` (NOLOGIN);
  - revoga todo acesso de `anon`/`authenticated` ao schema `app`. A API REST/PostgREST do Supabase **não expõe** nenhuma tabela do sistema; todo acesso passa pelo servidor Next.js;
  - liga RLS com negação por padrão em todas as tabelas.
- `db:bootstrap` envia o convite pelo Supabase Auth. No primeiro acesso, o administrador define a senha e cadastra o TOTP, porque o perfil é privilegiado.

Depois da migration, confira **Advisors → Security**. Avisos sobre tabelas expostas não devem aparecer, porque o schema `app` não está em *Exposed schemas*.

## 3. Projeto na Vercel

1. Importe o repositório (framework Next.js; build `pnpm build`; Node.js 22+).
2. **Settings → Environment Variables**: cadastre separadamente por ambiente, com os valores do projeto Supabase de cada um.

| Variável | Preview | Production | Exposta ao navegador? |
|---|---|---|---|
| `DATABASE_URL` | pooler (6543) do *preview* | pooler (6543) do *prod* | não |
| `DB_APP_ROLE` | `diskchopp_app` | `diskchopp_app` | não |
| `AUTH_PROVIDER` | `supabase` | `supabase` | não |
| `DEMO_MODE` | `false` | `false` | não |
| `REQUIRE_MFA_PRIVILEGED` | `true` | `true` | não |
| `APP_URL` | URL estável do preview (alias de branch) | domínio de produção | não |
| `NEXT_PUBLIC_SUPABASE_URL` | URL do projeto *preview* | URL do projeto *prod* | sim (público) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | publishable *preview* | publishable *prod* | sim (público) |
| `SUPABASE_SECRET_KEY` | secret *preview* (Sensitive) | secret *prod* (Sensitive) | **não** |
| `GEOCODER_PROVIDER` | `none` | `none` (ou provedor contratado) | não |

**Somente no ambiente Preview**, cadastre também:

| Variável | Valor |
|---|---|
| `MIGRATION_DATABASE_URL` | conexão session (5432) do *preview* com o papel dono do schema |
| `PREVIEW_SEED` | `true` |

Com elas, o build (`scripts/vercel-build.sh`, configurado em `vercel.json`):
- aplica as migrations a cada deploy de preview;
- popula com dados fictícios **apenas se o banco estiver vazio**.

Em **Production** essas variáveis não existem: o script só roda `pnpm build`, e as migrations de produção são aplicadas manualmente, com backup prévio.

**Papéis de banco recomendados**, em vez do usuário `postgres`:
- `diskchopp_owner`: LOGIN, dono do schema, usado só para as migrations;
- `diskchopp_server`: LOGIN, `NOINHERIT`, membro **apenas** de `diskchopp_app`, usado em `DATABASE_URL`.

No pooler do Supabase, o usuário fica `<papel>.<ref-do-projeto>`.

3. **Deployment Protection**: mantenha *Vercel Authentication* ligada nos previews.
4. Faça deploy da branch de trabalho. Ela vira um preview com as variáveis de *Preview*.

## 4. Homologação no preview (checklist)

- [ ] Login por convite, definição de senha e cadastro de TOTP para Administração/Financeiro. Sem TOTP, o acesso é redirecionado para `/mfa`.
- [ ] Usuários não privilegiados entram sem TOTP e veem apenas o menu do perfil.
- [ ] Logística: abre direto em `/agenda/motorista`; `/financas` vai para `/sem-permissao`; exportação responde 403.
- [ ] Fluxo vertical: cliente → preço negociado → pedido → confirmação → expedição → consumo de consignado → recebimento → encerramento.
- [ ] Bloqueio de margem mínima, estorno com motivo, contagem de estoque com aprovação.
- [ ] Exportações CSV/PDF com colunas restritas por perfil.
- [ ] Cabeçalhos: `Content-Security-Policy` com nonce, `Strict-Transport-Security`, `X-Frame-Options: DENY`.
- [ ] Na Data API do Supabase, um `select` com a chave publishable em `app.*` deve falhar (schema não exposto).
- [ ] Rate limit: 5 senhas erradas em 15 min bloqueiam o login daquele e-mail/IP.

## 5. Produção

1. Crie `diskchopp-prod` com as mesmas configurações do passo 1, mais SMTP próprio e backups/PITR.
2. Rode `db:migrate` e `db:bootstrap` contra o banco de produção.
3. Cadastre as variáveis de *Production* e conecte o domínio.
4. Promova o deploy homologado (*Promote to Production*).
5. Complete *Configurações → Empresa* (razão social, CNPJ, Pix, logo), as contas financeiras e a política de crédito com as taxas reais da operadora.
6. Cadastre os produtos, preços e equipamentos reais e convide os usuários.

Rollback e backup: ver [operacao.md](operacao.md).
