# DISK CHOPP

Sistema operacional interno da **JK CHOPP**. Cobre o pedido de ponta a ponta:

- cliente e preço negociado;
- pedido e expedição;
- consignação de barris;
- pagamento e encerramento;
- estoque e contagens, equipamentos (chopeiras e acessórios patrimoniais) e serviços técnicos;
- finanças, agenda, rotas e visão do motorista;
- dashboard e relatórios com exportação CSV/PDF.

**Stack:**
- Next.js 16 (App Router, Server Actions; `src/proxy.ts` no lugar do middleware), React 19, TypeScript e Tailwind v4;
- PostgreSQL com Drizzle ORM e RLS;
- autenticação local (desenvolvimento) ou Supabase Auth (preview/produção);
- pdfkit;
- testes com Vitest e Playwright.

## Rodando localmente

Pré-requisitos: Node.js 22+, pnpm 10 e PostgreSQL 14+ local.

```bash
pnpm install
cp .env.example .env.local        # valores locais padrão já funcionam
pnpm db:setup                     # cria o usuário e os bancos diskchopp e diskchopp_test
pnpm db:reset                     # migrations + RLS + dados fictícios reproduzíveis
pnpm dev                          # http://localhost:3000
```

Os testes de integração usam `.env.test` (versionado, só credenciais locais fictícias) e o banco `diskchopp_test`.

### Perfis de demonstração

Os perfis só funcionam com `AUTH_PROVIDER=local` + `DEMO_MODE=true` fora de produção. Senha: `demo12345`.

| Perfil | E-mail |
|---|---|
| Administração | `admin@jkchopp.local` |
| Comercial | `comercial@jkchopp.local` |
| Financeiro | `financeiro@jkchopp.local` |
| Estoque | `estoque@jkchopp.local` |
| Logística e técnico | `logistica@jkchopp.local`, `entregas@jkchopp.local` |

Todos os dados do seed são fictícios: clientes, documentos, endereços e telefones.

## Validação

```bash
pnpm validate        # lint + typecheck + testes unitários e de integração + build
pnpm test:e2e        # Playwright (desktop e celular) contra o servidor local
```

Detalhes em [docs/operacao.md](docs/operacao.md).

## Estrutura

| Caminho | Conteúdo |
|---|---|
| `src/domain/` | Regras puras e testáveis: dinheiro, preços, margem, totais, consignação, pagamentos, rotas, datas, permissões |
| `src/server/services/` | Serviços de domínio. Cada função valida a permissão, abre a transação com `withUser` (papel `diskchopp_app` + RLS) e audita |
| `src/server/auth/` | Interface `AuthProvider` com implementações `local` e `supabase`, sessão, MFA e rate limit |
| `src/server/reports/`, `src/server/pdf/` | Relatórios com colunas por permissão, CSV seguro, PDF |
| `src/app/(app)/` | Telas: dashboard, pedidos, clientes/CRM, produtos, serviços, equipamentos, estoque, finanças, agenda/rotas/motorista, relatórios, configurações |
| `db/migrations/` | Migrations versionadas (`0001_security.sql`: papéis, funções, RLS, grants) |
| `scripts/` | `setup-local-db.sh`, `migrate.ts`, `seed.ts` (fictício), `bootstrap.ts` (produção) |
| `tests/` | `unit/`, `integration/` (PostgreSQL real), `e2e/` (Playwright) |

## Segurança, em resumo

- Permissões granulares verificadas no servidor e **RLS com negação por padrão** em todas as tabelas. A migration falha se alguma tabela ficar sem RLS.
- O schema `app` não fica exposto à API pública do Supabase.
- MFA (TOTP) obrigatório para perfis privilegiados (Administração, Financeiro) no modo Supabase.
- CSP com nonce, HSTS e `frame-ancestors 'none'`.
- Server Actions com verificação de origem (CSRF).
- Rate limit de login.
- Idempotência nas operações financeiras e de estoque.
- Validação real de upload.
- Trilha de auditoria.
- PDFs e exportações com `no-store`, colunas restritas por perfil e neutralização de fórmulas em CSV.
- Segredos (`SUPABASE_SECRET_KEY`) somente no servidor.

## Documentação

- [Matriz de permissões](docs/permissoes.md)
- [Regras de cálculo e data-base das métricas](docs/regras-de-calculo.md)
- [Validação, backup, restauração e rollback](docs/operacao.md)
- [Supabase + Vercel: preview isolado e produção](docs/deploy-supabase-vercel.md)
- [Premissas e limitações](docs/premissas-e-limitacoes.md)
- [Passo a passo: ações manuais do preview](docs/passo-a-passo-preview.md)
