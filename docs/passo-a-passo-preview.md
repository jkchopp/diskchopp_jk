# Passo a passo: ações manuais para ligar o preview

Este guia cobre só o que exige o seu login ou envolve segredos. O resto já está configurado:

- **Supabase `diskchopp-preview`** (ref `wncdspugiqecwmxfnard`, região São Paulo): papéis `diskchopp_app` e `diskchopp_server` criados.
- **Vercel `diskchopp`:**
  - ligado ao GitHub;
  - variáveis públicas do Preview cadastradas;
  - builds de produção bloqueados;
  - branch `preview` para homologação.

Tempo estimado: 15 minutos. Siga na ordem.

## Links diretos

| Onde | Link |
|---|---|
| 1.1 SQL Editor (senha do `diskchopp_server`) | https://supabase.com/dashboard/project/wncdspugiqecwmxfnard/sql/new |
| 1.2 Senha do banco | https://supabase.com/dashboard/project/wncdspugiqecwmxfnard/database/settings |
| 1.3 Conexões (botão Connect) | https://supabase.com/dashboard/project/wncdspugiqecwmxfnard?showConnect=true |
| 1.4 Chaves de API | https://supabase.com/dashboard/project/wncdspugiqecwmxfnard/settings/api-keys |
| 1.5 Provedores / cadastro público | https://supabase.com/dashboard/project/wncdspugiqecwmxfnard/auth/providers |
| 1.5 MFA (TOTP) | https://supabase.com/dashboard/project/wncdspugiqecwmxfnard/auth/mfa |
| 1.5 URLs de redirecionamento | https://supabase.com/dashboard/project/wncdspugiqecwmxfnard/auth/url-configuration |
| 2.2 Variáveis da Vercel | https://vercel.com/almatti-creatives-projects/diskchopp/settings/environment-variables |
| 2.3 Branch de produção | https://vercel.com/almatti-creatives-projects/diskchopp/settings/git |
| Deploys | https://vercel.com/almatti-creatives-projects/diskchopp/deployments |
| 2.4 Visibilidade do repositório | https://github.com/jkchopp/diskchopp_jk/settings |

---

## Parte 1: Supabase (https://supabase.com/dashboard)

Abra a organização **jkchopp** e entre no projeto **diskchopp-preview**.

### 1.1 Senha do usuário da aplicação

1. No menu lateral, clique em **SQL Editor** → **New query**.
2. Gere uma senha forte, de 24 caracteres ou mais, só com letras e números. Pode usar o gerenciador de senhas. Evite `@ : / ? #`, porque quebram a URL de conexão.
3. Cole o comando abaixo, trocando `SUA_SENHA_APP`, e clique em **Run**:
   ```sql
   alter role diskchopp_server password 'SUA_SENHA_APP';
   ```
4. Guarde essa senha no gerenciador. Ela é usada no passo 2.2.

### 1.2 Senha do banco (usuário `postgres`)

1. Vá em **Project Settings** (engrenagem) → **Database**.
2. Em **Database password**, clique em **Reset database password**.
3. Gere outra senha forte, também só com letras e números, e salve. Guarde-a: ela é usada no passo 2.2.

### 1.3 Copiar as conexões

1. Clique no botão **Connect**, no topo do projeto.
2. Na seção **Transaction pooler** (porta **6543**), copie a URI. Ela tem este formato:
   `postgresql://postgres.wncdspugiqecwmxfnard:[YOUR-PASSWORD]@aws-X-sa-east-1.pooler.supabase.com:6543/postgres`
3. Na seção **Session pooler** (porta **5432**), copie a URI. É igual, mas termina em `:5432/postgres`.
4. Anote o host exato (`aws-X-sa-east-1.pooler.supabase.com`).

### 1.4 Chave secreta

1. **Project Settings** → **API Keys**.
2. Em **Secret keys**, copie a chave `sb_secret_...`. Se não existir, clique em **Create new secret key**.
3. **Nunca** cole essa chave em chat, e-mail ou código.

### 1.5 Autenticação

1. **Authentication** → **Sign In / Providers**:
   - **Email**: habilitado.
   - **Allow new users to sign up**: **desligado**, porque o acesso é só por convite.
   - Clique em **Save**.
2. **Authentication** → **Multi-Factor**: em **TOTP (App Authenticator)**, selecione **Enabled** e salve.
3. **Authentication** → **URL Configuration**:
   - **Site URL**: `https://diskchopp-git-preview-almatti-creatives-projects.vercel.app`
   - **Redirect URLs** → **Add URL**, adicione as duas:
     - `https://diskchopp-git-preview-almatti-creatives-projects.vercel.app/auth/callback`
     - `https://*-almatti-creatives-projects.vercel.app/auth/callback`
   - Salve.

---

## Parte 2: Vercel (https://vercel.com)

Abra a equipe **Almatti Creative's projects** e entre no projeto **diskchopp**.

### 2.1 Abrir as variáveis

Vá em **Settings** → **Environment Variables** → **Add New**.

Para cada variável abaixo:
- marque **somente Preview** (desmarque Production e Development);
- marque **Sensitive**.

### 2.2 Cadastrar

| Key | Value |
|---|---|
| `DATABASE_URL` | URI do **Transaction pooler** (6543), com o usuário trocado: `postgresql://diskchopp_server.wncdspugiqecwmxfnard:SUA_SENHA_APP@aws-X-sa-east-1.pooler.supabase.com:6543/postgres` |
| `MIGRATION_DATABASE_URL` | URI do **Session pooler** (5432) com o usuário `postgres` e a senha do passo 1.2: `postgresql://postgres.wncdspugiqecwmxfnard:SENHA_DO_BANCO@aws-X-sa-east-1.pooler.supabase.com:5432/postgres` |
| `SUPABASE_SECRET_KEY` | a chave `sb_secret_...` do passo 1.4 |

Cadastre também, sem marcar Sensitive:

| Key | Value |
|---|---|
| `APP_URL` | `https://diskchopp-git-preview-almatti-creatives-projects.vercel.app` |

Confira na lista se as 4 aparecem só com o selo **Preview**.

### 2.3 (Recomendado) Branch de produção

Em **Settings** → **Git** → **Production Branch**, troque para `main` e salve.

A branch `main` ainda não existe, e isso é proposital: nada vai para produção até a homologação ser aprovada. A trava de build de produção continua ativa como segunda proteção.

### 2.4 (Opcional) Repositório privado

O repositório `jkchopp/diskchopp_jk` está **público**. Ele não contém segredos, mas para código interno o recomendado é privado: GitHub → repositório → **Settings** → **General** → **Danger Zone** → **Change visibility** → **Private**.

---

## Parte 3: Me avise

Responda no chat com:
1. "variáveis cadastradas";
2. o **e-mail do administrador do preview**, que vai receber o convite.

**Não envie** senhas, URLs com senha nem chaves.

Depois disso, eu:
- refaço o deploy do preview. O build aplica as migrations, confere o RLS e popula com dados fictícios;
- envio o convite ao administrador;
- confiro os avisos de segurança do Supabase;
- rodo o checklist de homologação de `docs/deploy-supabase-vercel.md`.

## Parte 4: Seu primeiro acesso (após o convite)

1. Abra o e-mail **"You have been invited"** e clique no link.
2. A Vercel pode pedir login na sua conta, porque o preview é protegido. Entre.
3. Defina a senha do DISK CHOPP.
4. Na tela de verificação em duas etapas:
   - escaneie o QR code com um app autenticador (Google Authenticator, Microsoft Authenticator, 1Password etc.);
   - digite o código de 6 dígitos.
5. Pronto. Em **Configurações → Usuários** você convida os demais perfis para testar.
