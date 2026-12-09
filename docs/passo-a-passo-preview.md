# Passo a passo: o que falta para ligar o preview

São só **3 coisas**, todas com cliques. Você não copia nem cola nenhuma senha ou chave.

---

## 1) Conectar o Supabase à Vercel (cerca de 3 min)

A integração oficial envia sozinha as credenciais do banco para a Vercel.

1. Abra: https://supabase.com/dashboard/project/wncdspugiqecwmxfnard/settings/integrations
2. Na seção **Vercel Integration**, clique em **Install Vercel integration**. Uma página da Vercel abre.
3. Na Vercel, escolha a equipe **Almatti Creative's projects** e confirme a instalação.
4. De volta ao Supabase, ligue o projeto **diskchopp-preview** ao projeto da Vercel **diskchopp**:
   - clique em **Add new project connection**;
   - escolha `diskchopp`;
   - clique em **Connect**.
5. Se aparecer uma opção de quais ambientes sincronizar, marque **Preview**.

Se a página do passo 1 não mostrar essa seção, use o caminho pela Vercel:
1. Abra https://vercel.com/integrations/supabase e clique em **Add Integration**.
2. Escolha a equipe e o projeto **diskchopp**.
3. Em seguida, escolha o projeto Supabase **diskchopp-preview**.

## 2) Ajustar o login do Supabase (cerca de 2 min)

**a. Fechar o cadastro público** (o acesso é só por convite)
1. Abra: https://supabase.com/dashboard/project/wncdspugiqecwmxfnard/auth/providers
2. **Desligue** a opção **Allow new users to sign up**.
3. Clique em **Save**.

**b. Endereço de retorno do login**
1. Abra: https://supabase.com/dashboard/project/wncdspugiqecwmxfnard/auth/url-configuration
2. Em **Site URL**, cole o endereço abaixo e clique em **Save**:
   `https://diskchopp-git-preview-almatti-creatives-projects.vercel.app`
3. Em **Redirect URLs**, clique em **Add URL**, cole o endereço abaixo e salve:
   `https://diskchopp-git-preview-almatti-creatives-projects.vercel.app/auth/callback`

## 3) Me avisar no chat

Escreva **"feito"** e me passe o **e-mail do administrador do preview**, a pessoa que recebe o primeiro convite.

Depois disso, faço o resto:
- publico o preview, que cria as tabelas, aplica as regras de segurança e coloca os dados fictícios;
- envio o convite;
- confiro a segurança;
- testo o sistema.

---

## Recomendados (quando puder)

- **Branch de produção = `main`**: https://vercel.com/almatti-creatives-projects/diskchopp/settings/git → **Production Branch** → `main` → **Save**. É uma proteção extra: nada vai para produção sem aprovação. Builds de produção já estão bloqueados.
- **Repositório privado**: https://github.com/jkchopp/diskchopp_jk/settings → no fim da página, **Change visibility** → **Private**.

## Observações técnicas

- A integração cadastra variáveis como `POSTGRES_URL` e `SUPABASE_SERVICE_ROLE_KEY`. O sistema já as reconhece no lugar de `DATABASE_URL`, `MIGRATION_DATABASE_URL` e `SUPABASE_SECRET_KEY` (`src/lib/db-env.ts`).
- A integração pode copiar as credenciais também para o ambiente Production. Isso não tem efeito, porque builds de produção são cancelados.
  - Antes da produção real, remova essas variáveis do ambiente Production e use um projeto Supabase próprio de produção (`docs/deploy-supabase-vercel.md`).
- Com a integração, a aplicação conecta com o usuário `postgres` do pooler. Cada transação continua rebaixada para o papel `diskchopp_app`, sujeito às regras de acesso do banco (RLS).
  - Para produção, recomenda-se o usuário dedicado `diskchopp_server`, que já existe no banco do preview.
