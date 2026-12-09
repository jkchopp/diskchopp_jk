# Consulta de CNPJ (CNPJá)

## Onde aparece

| Tela | O que faz |
|---|---|
| **Pedidos → Novo pedido → Novo cliente** (cadastro rápido) | Pessoa Física/Jurídica. Em PJ: "Consultar CNPJ". Primeiro verifica o cadastro interno: se o CNPJ já existe, oferece **Usar cliente cadastrado** (sem consulta externa e sem débito; preços negociados e condições continuam valendo) ou **Atualizar dados cadastrais** (com `customers.edit`). Senão consulta, preenche os campos vazios e mostra o comparativo. |
| **Clientes → Novo / Editar** (pontos fixos e eventuais) | Seletor PF/PJ. CPF segue manual; CNPJ tem o botão. Novo cadastro: preenche os campos vazios. Cadastro existente: comparativo campo a campo (atualização cadastral). |
| **Configurações → Empresa e regras** | O administrador consulta o CNPJ da JK CHOPP, confere o comparativo e aplica só os campos escolhidos. Mostra o modo ativo e o botão "Ver saldo de créditos CNPJá" (só administrador). |

Exibição e filtros, **sem consulta externa**: lista de clientes (documento formatado), ficha do cliente (documento, verificação, matriz/filial, situação, CNAE, IE, endereço cadastral, alerta de documento repetido), detalhe do pedido, PDF do pedido (CNPJ da empresa e documento do cliente formatados), busca de clientes por documento (aceita letras e pontuação).

Não há outros cadastros com CNPJ: fornecedores são texto livre e a chave PIX é só um dado de pagamento.

## Regras

- **Nada é consultado ao digitar, colar, navegar ou abrir formulário.** O botão só habilita com documento completo e válido pelo dígito verificador.
- Durante a consulta: botão bloqueado (sem duplo clique), aviso de carregamento, dados digitados mantidos. Se o CNPJ mudar, a resposta antiga é descartada.
- Nada é salvo pela consulta: os campos são preenchidos no formulário e o usuário confirma ao salvar. O servidor lê os dados da consulta pelo `registryLookupId` (registrado no banco), nunca do navegador, e confere que o CNPJ do formulário é o mesmo consultado e que a consulta é do próprio usuário.
- Comparativo: só mostra campos com valor na consulta. Vazio, nulo ou ausente nunca sobrescreve.
- **Regra JK:** o endereço da CNPJá vai para o **endereço cadastral** (`customers.registered_address`). O endereço de entrega muda só com a ação explícita **"Usar também como endereço de entrega"**. Endereço de evento, ponto de entrega, contatos local e comercial, preços negociados, condições de pagamento e observações do CRM não são alterados.
- Pedidos confirmados guardam um **retrato do cliente** (`orders.customer_snapshot`). Detalhe e PDF de pedidos confirmados mostram os dados da confirmação. Pedidos que já existiam receberam o retrato com os dados da data da migração.
- Verificação registrada no cadastro (`registry.verification`): `check_digit` (validado pelo dígito, entrada manual) ou `found` (encontrado na CNPJá).
- Situação diferente de "Ativa": cadastro sinalizado para revisão (selo vermelho na ficha). Nenhuma operação é bloqueada.
- Data da consulta (`lookedUpAt`) separada da data dos dados (`dataUpdatedAt`). A tela distingue "Não consultado" de "Não informado". O regime tributário nunca é inferido.

## Documento: normalização e validação

- O documento é texto em maiúsculas, sem `.` `/` `-` e espaços. Zeros à esquerda são mantidos. Qualquer outro caractere é recusado.
- CNPJ numérico e **alfanumérico** (12 posições `[0-9A-Z]` + 2 dígitos numéricos; valor = ASCII − 48; pesos 2–9; módulo 11). O mesmo código (`src/domain/tax-id.ts`) roda no navegador e no servidor.
- A migração `0003_cnpj_registry.sql` normalizou os documentos existentes. Duplicidades antigas são sinalizadas na ficha ("Documento repetido em N outro(s) cadastro(s)") sem mexer em vínculos. A mesclagem continua manual, em Clientes.
- Ao salvar, o documento é validado quando informado ou alterado. Cadastros antigos com documento inválido continuam editáveis sem mexer no documento.

## Provedor (somente servidor)

Arquivo `src/server/cnpj/provider.ts`. Hosts fixos (`api.cnpja.com`, `open.cnpja.com`), `redirect: "error"`, timeout, validação zod tolerante, conferência de que o `taxId` devolvido é o pedido. A chave, os cabeçalhos e a resposta bruta não vão para logs, banco, PDFs nem mensagens. O banco (`app.cnpj_lookups`) guarda só o resultado mapeado, para auditoria, limite de uso e reaproveitamento.

| Modo (`CNPJA_MODE`) | Comportamento |
|---|---|
| `commercial` | `GET https://api.cnpja.com/office/{cnpj}` com `Authorization: <CNPJA_API_KEY>`, `strategy=CACHE_IF_ERROR`, `maxAge`, `maxStale`, `sync=true`. Lê `cnpja-request-cost`. |
| `public` | `GET https://open.cnpja.com/office/{cnpj}`, sem chave. Só dados básicos. |
| `mock` | Dados fictícios, sem rede. **Padrão fora de produção (Preview).** |
| `disabled` | O botão avisa e o preenchimento é manual. **Padrão em produção** enquanto não houver chave. |

Ações com custo, só com `customers.registry_paid` e confirmação na tela:
- **Dados fiscais (IE/Simples):** `simples=true&registrations=ORIGIN`. Com várias IEs, o usuário escolhe uma.
- **Atualizar online:** `strategy=ONLINE`, sempre debita.

Saldo: `GET /credit` só para administrador, sob demanda, com cache de 1 minuto. Geocodificação é independente: as coordenadas continuam manuais e "usar como entrega" limpa lat/lng.

Proteções:
- autenticação e permissão checadas antes da chamada;
- limite por usuário e operação (12/min básica; 3/min fiscal e online);
- consultas simultâneas iguais compartilham uma chamada;
- consulta recente (24 h) do mesmo CNPJ é reaproveitada sem novo débito.

Não há nova tentativa automática nem fallback entre provedores, a menos que o administrador ligue `CNPJA_FALLBACK_PUBLIC=true` (só para consulta básica, em falha ou falta de crédito na comercial).

Erros mostrados (entrada manual sempre permitida):

| Situação | Mensagem |
|---|---|
| inválido | Erro no campo; nada é consultado. |
| 401/403 | "O serviço precisa de configuração." |
| 404 | "CNPJ não localizado nesta consulta." |
| 429 crédito | Motivo, sem tentar de novo. |
| 429 limite | Tempo de `Retry-After`. |
| 5xx / timeout | Formulário mantido, com "Tentar novamente". |
| dados parciais / cache antigo | Aviso na tela. |

### CNPJs do modo simulado (fictícios)

| CNPJ | Resultado |
|---|---|
| 11.222.333/0001-81 | Matriz ativa (no seed, é o "Bar do Zé": testa "Usar cliente cadastrado") |
| 11.222.333/0002-62 | Filial (RJ) |
| 12.ABC.345/01DE-35 | Alfanumérico (exemplo oficial da Receita) |
| 99.999.999/0001-91 | 404 |
| 99.999.998/0001-47 | 429 créditos |
| 99.999.997/0001-00 | 429 limite (Retry-After 30 s) |
| 99.999.996/0001-58 | 503 |
| 99.999.995/0001-03 | Dados antigos (stale) |
| 99.999.994/0001-69 | Situação "Baixada" |
| 99.999.993/0001-14 | Dados parciais |

Definidos em `MOCK_CNPJ` (`src/server/cnpj/provider.ts`). Qualquer outro CNPJ válido devolve uma empresa fictícia genérica.

## Como ativar cada modo

1. **Preview (já configurado):** `CNPJA_MODE=public` — dados reais da Receita pela API pública gratuita da CNPJá (cerca de 5 consultas por minuto). Escolhido a pedido do responsável para conferir cadastros reais no preview.
2. **Comercial:** na Vercel → Project → Settings → Environment Variables, crie no ambiente desejado:
   - `CNPJA_MODE=commercial`;
   - `CNPJA_API_KEY` = a chave da CNPJá (marque como *Sensitive*);
   - opcionais: `CNPJA_MAX_AGE_DAYS` (30), `CNPJA_MAX_STALE_DAYS` (365), `CNPJA_TIMEOUT_MS` (8000).
   
   Depois, faça um novo deploy.
3. **Pública:** `CNPJA_MODE=public`, sem chave. Tem limite baixo de uso.
4. **Desativada:** `CNPJA_MODE=disabled`.

## Permissões

- `customers.registry_lookup`: consultar (Administração e Comercial).
- `customers.registry_paid`: dados fiscais e atualização online (Administração).
- Atualizar cliente existente: `customers.edit`.
- Configurações: `settings.edit`.
- Saldo: `users.admin` + `settings.edit`.

## Verificação

A integração foi verificada **apenas com respostas simuladas** (modo `mock` e respostas HTTP falsas nos testes do provedor, para os modos comercial e público).

Nesta sessão não foi possível ler a documentação oficial da CNPJá: a rede do ambiente de desenvolvimento bloqueia o domínio. Por isso ficam como **não confirmados**:
- o formato exato da resposta, do cabeçalho de autorização e do `/credit`;
- a forma de distinguir os dois tipos de 429;
- o suporte da CNPJá ao CNPJ alfanumérico.

O código é tolerante a campos ausentes e recusa respostas fora do formato, caindo na entrada manual. Antes de ligar o modo comercial, faça uma consulta controlada com o CNPJ de teste indicado na documentação da CNPJá e confira o resumo na tela.

Testes: `tests/unit/cnpj.test.ts` (26), `tests/integration/cnpj.test.ts` (21), `tests/e2e/cnpj.spec.ts`.
