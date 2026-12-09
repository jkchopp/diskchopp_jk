# Celular, tablet e aplicativo instalável (PWA)

## Falha de abertura: causas reproduzidas e correções

| Sintoma | Causa | Correção |
|---|---|---|
| Tela "This page couldn't load" em inglês, sem menu e sem saída, ao abrir o app | Erro transitório do servidor ou do banco (ex.: Supabase indisponível ou lento) no layout autenticado. Não havia `error.tsx` nem `global-error.tsx`. Reproduzido com o Postgres parado: abrir `/pedidos` direto e navegar pelo menu. | `src/app/error.tsx`, `src/app/(app)/error.tsx` e `src/app/global-error.tsx` em pt-BR, com **Tentar novamente**, **Recarregar página**, **Ir para o início**, aviso de sem conexão e código para o suporte. |
| Navegação parada, sem retorno visual | Sem `loading.tsx`: a tela antiga ficava até o servidor responder. | `src/app/(app)/loading.tsx` mostra um esqueleto imediatamente. |
| Depois de uma nova versão, a aba antiga quebra (arquivo JS inexistente ou "Server Action not found", HTTP 409) | O cliente antigo chamava o servidor novo. | Recarga automática única quando o erro é de versão antiga. O service worker versionado avisa **"Nova versão disponível — Atualizar"**. Testado com a versão antiga aberta, sem tela branca. |
| Sessão expirada: o usuário volta à tela inicial e perde o contexto | O redirecionamento ia para `/login` sem destino. | `/login?next=<tela>`, com retorno à mesma tela; o destino é validado contra open redirect. Ações com sessão expirada mostram **Entrar novamente**. |
| Menu do celular não fechava com Esc nem ao tocar fora, e fechava outros `<details>` da página | O menu era feito com `<details>` e fechado por um `querySelectorAll("details[open]")` global. | Gaveta lateral com `<dialog>`: foco preso, fecha com Esc, toque no fundo, escolha de item e troca de rota. |

O build de produção local abre sem erros de JS, hidratação ou CSP em home, login e telas internas, por acesso direto, recarga e menu. O preview na Vercel não registrou erros de execução nos últimos 7 dias. O plano Hobby guarda logs só por 1 hora.

## Layout responsivo

- **Celular (< 768 px):** cabeçalho compacto com menu, marca, relógio e tema. A gaveta traz nome e perfil, data por extenso, tema, **Instalar aplicativo** e **Sair**. Respeita as áreas seguras (`viewport-fit=cover`).
- **Tablet em retrato (768–1023 px):** saudação "Olá, nome" e data no cabeçalho; menu na gaveta.
- **Tablet em paisagem e desktop (≥ 1024 px):** barra lateral fixa, como antes.
- **Tabelas:** abaixo de 640 px viram cartões, com "Coluna: valor" em cada linha (`Table` em `components/ui.tsx`, opção `stack={false}` para manter a grade). Acima disso a rolagem horizontal fica só dentro da tabela.
- **Formulários:** uma coluna abaixo de 400 px. Campos com 16 px em telas de toque, para o iPhone não dar zoom. Alvos de toque de 44 px (`pointer-coarse`).
- **Pedido:** no celular, "Etapa X de 5", barra de progresso tocável e barra fixa **Voltar / Avançar / Salvar** acima do teclado (`interactive-widget=resizes-content`). O estado fica no formulário e não se perde ao trocar de etapa ou girar a tela.
- **Diálogos:** rolam por dentro (`max-height: 100dvh`) e a página atrás não rola.
- **PDF:** diálogo com **Laranja econômico** ou **Preto e branco**, **2 vias (JK + cliente)** ou **1 via**, mais **Abrir/imprimir** e **Baixar**. Sempre A4; o padrão é laranja econômico e 2 vias. A rota aceita `?cor=pb|laranja&vias=1|2`.

## PWA

- **Manifesto** (`src/app/manifest.ts`, em `/manifest.webmanifest`):
  - `id` estável `/?app=diskchopp` (não altere);
  - `start_url` e `scope` `/`, `display: standalone`, `lang: pt-BR`;
  - cores da marca;
  - ícones 192 e 512 (comum e maskable) e `apple-touch-icon` em 180.
- **Ícones** (`public/icons/`): **provisórios**, gerados a partir de `public/logo.svg`. Troque-os pelos oficiais nos mesmos tamanhos, mantendo a margem segura de 20% nos maskable.
- **Service worker** (`/sw.js`, gerado por `src/app/sw.js/route.ts`):
  - a versão é o commit do build;
  - na ativação apaga os caches antigos `diskchopp-*`;
  - guarda **só** arquivos públicos: `/_next/static/*`, ícones, logo e a página offline;
  - **nunca** guarda páginas, RSC, APIs, PDFs, sessões, pedidos, clientes ou finanças.
- **Offline:** a navegação mostra `public/offline.html` com **Tentar novamente**. Nada é salvo sem resposta do servidor.
- **Instalar aplicativo:** fica no menu do celular, na barra lateral e em Configurações.
  - Android, Chrome e Edge usam o fluxo nativo (`beforeinstallprompt`).
  - No iPhone e no iPad aparecem as instruções: Safari → **Compartilhar** → **Adicionar à Tela de Início**.
  - Quando o app já está aberto instalado, o item some.
- **CSP:** `worker-src 'self'` e `manifest-src 'self'`.

## Validação

| Item | Como | Resultado |
|---|---|---|
| Larguras 320, 360, 390, 768, 1024, 1280 e 1440 | Playwright em todas as telas, com rolagem horizontal da página medida | Sem estouro. O único resto foi de 3 px no detalhe do pedido em 1024. |
| Pedido completo no celular | `tests/e2e/mobile-app.spec.ts` (Pixel 7): etapas, Voltar/Avançar, rotação, salvar, confirmar, expedir, pagamento parcial, consumo consignado e PDF | Passou |
| Sessão | Acesso direto sem sessão volta à tela após o login; sessão expirada mostra **Entrar novamente** | Passou |
| PWA | Manifesto, ícones, registro do service worker, conteúdo do cache, offline e retorno, atualização de versão com a aba antiga aberta | Passou (emulação) |

**Pendente em aparelho real.** Navegador automatizado não instala PWA nem abre teclado virtual. Falta conferir:

- **Android (Chrome):** instalação pelo botão, abrir pelo ícone, login, logout e expiração em tela cheia.
- **iPhone (Safari):** Adicionar à Tela de Início e áreas seguras.
- **Tablet:** retrato e paisagem.
