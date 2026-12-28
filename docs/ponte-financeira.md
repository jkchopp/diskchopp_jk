# Ponte financeira — DISK CHOPP ⇄ JK GESTÃO ⇄ Gestão Multi Empresas

Contrato único que os três sistemas implementam. Cada sistema mantém seus próprios dados
(pedidos, itens, estoque ficam onde estão). A ponte troca, em tempo real:
- **cadastros** (o DISK CHOPP é o sistema principal): clientes completos — sempre marcados como
  **ponto fixo** ou **evento** — e produtos com litragens e preços;
- **financeiro**: títulos a receber (valor, pago, em aberto, vencimento, boleto) e pagamentos.

Versão do contrato: **v1**. Qualquer mudança incompatível vira `/v2`.

---

## 1. Papéis

| Sistema | Sigla (`origem`) | Papel |
|---|---|---|
| DISK CHOPP | `diskchopp` | Gera títulos a partir dos pedidos. Dono do valor do título. |
| JK GESTÃO | `jkgestao` | Controle de boletos, clientes e cobrança. Pode registrar pagamentos/baixas. |
| Gestão Multi Empresas | `multiempresas` | Visão consolidada por empresa. Recebe tudo; pode registrar pagamentos. |

Regras de dono:
- **Título**: o sistema que criou é o dono do valor, vencimento e cancelamento. Os outros só leem.
- **Pagamento**: qualquer sistema pode registrar. Cada pagamento tem um id global único
  (`origem:id`), então nunca é contado duas vezes. Estorno só pelo sistema que registrou.
- **Cliente e produto**: o **DISK CHOPP é o sistema principal**. Cliente ou produto cadastrado/alterado
  no DISK CHOPP chega na hora nos outros sistemas, que **criam se não existir e atualizam se existir**.
  A chave é a `ref` (`diskchopp:cli:<id>`, `diskchopp:prod:<id>`), nunca o nome.
- **Ponto fixo × evento**: é parte da identidade do cliente. O mesmo CNPJ/CPF pode ter um cadastro de
  ponto fixo e outro de evento no DISK CHOPP — são **dois clientes diferentes** e não podem ser juntados.
  Quem recebe guarda o `tipo` e mostra na tela; se o `tipo` mudar no DISK CHOPP, atualiza lá também.
- Cliente criado em outro sistema: vai para o DISK CHOPP só para ser **ligado** (por CNPJ/CPF do mesmo
  tipo, ou manualmente na tela); o DISK CHOPP não cria cadastro a partir de outro sistema.

## 2. Transporte e segurança

- HTTPS, servidor → servidor. **Nunca** chamar a ponte do navegador.
- Cada sistema expõe:
  - `POST /api/ponte/v1/eventos` — recebe um lote de eventos.
  - `GET  /api/ponte/v1/titulos?desde=<ISO8601>&cursor=<opaco>` — lista títulos alterados (conferência).
- Autenticação por **HMAC-SHA256** com segredo compartilhado por par de sistemas:
  - Cabeçalhos: `X-Ponte-Origem`, `X-Ponte-Timestamp` (epoch em segundos), `X-Ponte-Assinatura`
    = hex(HMAC_SHA256(segredo, `${timestamp}.${corpo_bruto}`)).
  - No `GET`, o "corpo" assinado é o **caminho com a query**, exatamente como enviado
    (ex.: `/api/ponte/v1/titulos?desde=2026-12-01T00:00:00.000Z`).
  - O segredo do par é o mesmo nos dois lados: `PONTE_SEGREDO_JKGESTAO` no DISK CHOPP tem o mesmo
    valor que `PONTE_SEGREDO_DISKCHOPP` no JK GESTÃO. Mínimo de 16 caracteres (recomendado: 40+ aleatórios).
  - `PONTE_URL_<SIGLA>` é só a base do outro sistema (ex.: `https://gestao.exemplo.com`), sem `/api/...`.
  - Rejeitar se o timestamp tiver mais de 5 minutos de diferença ou a assinatura não bater
    (comparação em tempo constante).
- Segredos e URLs só em variáveis de ambiente do servidor:
  `PONTE_SEGREDO_<SIGLA>`, `PONTE_URL_<SIGLA>` (ex.: `PONTE_SEGREDO_JKGESTAO`).
  Nunca no Git, no navegador, em PDFs, em logs ou em mensagens de erro.
- Logs da ponte: só ids, tipo de evento e resultado. Sem nome, documento, telefone ou valores
  de clientes.
- Respostas: `200` lote processado (com resultado por evento), `401` assinatura inválida,
  `400` formato inválido, `5xx` tente de novo.
- Resposta do `POST /eventos`: `{ "resultados": [ { "id": "<id do evento>", "resultado": "ok|ignorado|erro", "mensagem": "…" } ] }`.
  `erro` = o outro lado deve mostrar na tela de erros (sem reenviar em loop); `ignorado` = não se aplica a este sistema.
- Resposta do `GET /titulos`: `{ "titulos": [ <dados de titulo.upsert> ], "proximo_cursor": "…" | null }`.
  Título cancelado aparece com `situacao: "cancelado"`. Repita com `cursor` até vir `null`.

## 3. Eventos

Lote: `{ "eventos": [Evento, ...] }` (máx. 100 por lote). Ordem dentro do lote:
produtos → clientes → títulos → pagamentos → boletos (cada evento já encontra o que referencia).

Campos comuns de todo evento:
```json
{
  "id": "diskchopp:evt:6f1c…",      // único e estável; usado para não processar duas vezes
  "tipo": "titulo.upsert",
  "origem": "diskchopp",
  "ocorrido_em": "2026-12-28T14:03:00Z",
  "dados": { … }
}
```

Valores em **centavos (inteiro)**. Datas em ISO 8601; datas sem hora como `AAAA-MM-DD`.
Documento só com dígitos.

### `cliente.upsert`  (o DISK CHOPP é o principal; quem recebe cria ou atualiza)
```json
{
  "ref": "diskchopp:cli:<uuid>",
  "versao": 812,                      // cresce a cada mudança; ignorar versão menor ou igual à já salva
  "tipo": "ponto_fixo",               // OBRIGATÓRIO: "ponto_fixo" ou "evento" ("eventual" = evento, versões antigas)
  "documento": "12345678000190",     // CNPJ/CPF só dígitos, ou null
  "nome": "Razão social ou nome",
  "nome_fantasia": "…",
  "telefone": "…",
  "email": "…",
  "endereco": { "logradouro": "…", "numero": "…", "complemento": null, "bairro": "…",
                "cidade": "…", "uf": "SP", "cep": "01001000" },   // ou null
  "contatos": [ { "nome": "…", "cargo": "Gerente", "telefone": "…" } ],
  "condicao_pagamento": "Boleto 30 dias",                          // ou null
  "situacao": "ativo",                // "ativo" | "inativo" | "prospecto"
  "ativo": true,
  "mesclado_em": null,                // se o cadastro foi juntado a outro: a ref do que ficou
  "precos_especiais": [               // preços combinados só com este cliente (substituem a tabela)
    { "produto_ref": "diskchopp:prod:<uuid>", "litros": 50, "preco_litro_e4": 129000, "valor_barril": 64500 }
  ],
  "ref_principal": null,              // só quando OUTRO sistema envia um cliente que veio do DISK CHOPP
  "atualizado_em": "…"
}
```
Como aplicar (quem recebe):
1. Procurar pela `ref`. Achou → atualizar tudo (inclusive o `tipo`).
2. Não achou → procurar por `documento` **com o mesmo `tipo`** e ainda sem `ref` do DISK CHOPP.
   Um só → ligar a esse e atualizar. Nenhum → **criar**. Mais de um → criar e marcar para conferência.
3. `mesclado_em` preenchido → desativar este cadastro e passar a usar o indicado.
4. Não reenviar ao DISK CHOPP um cliente que veio dele. Se reenviar, mandar `ref_principal` com a ref do DISK CHOPP.

### `produto.upsert`  (só o DISK CHOPP envia)
```json
{
  "ref": "diskchopp:prod:<uuid>",
  "versao": 813,
  "nome": "JK PILSEN",
  "marca": "JK",
  "tipo_cerveja": "Pilsen",
  "ativo": true,
  "variantes": [
    { "litros": 30, "ativo": true,
      "valor_barril_ponto_fixo": 42000, "valor_barril_evento": 48000,      // centavos (o que o cliente paga pelo barril)
      "preco_litro_ponto_fixo_e4": 140000, "preco_litro_evento_e4": 160000 } // por litro em 1/10.000 de real (precisão total)
  ],
  "atualizado_em": "…"
}
```
Preço de **ponto fixo** e de **evento** são tabelas diferentes: usar o do tipo do cliente.
Preço `null` = sem preço de tabela para aquele tipo. O custo não é enviado.
Criar se não existir, atualizar se existir (pela `ref`). Produto inativo continua existindo (pedidos antigos).

### `titulo.upsert`  (enviado pelo dono, sempre com o estado completo)
```json
{
  "ref": "diskchopp:tit:<uuid-do-pedido>",
  "versao": 7,                        // cresce a cada mudança; ignorar versão menor ou igual à já salva
  "empresa": { "documento": "CNPJ da empresa JK que vendeu", "nome": "…" },
  "cliente_ref": "diskchopp:cli:<uuid>",
  "cliente_documento": "12345678000190",
  "numero": "PED-202612-00624",       // número legível do pedido
  "descricao": "Pedido #624",
  "emissao": "2026-12-22",
  "vencimento": "2027-01-21",         // null se à vista sem vencimento
  "valor_total": 60000,
  "valor_pago": 20000,
  "valor_aberto": 40000,
  "situacao": "aberto|parcial|pago|vencido|cancelado",
  "forma_prevista": "boleto|pix|dinheiro|cartao|outro",
  "boleto": {                          // opcional
    "codigo": "ID do boleto",
    "linha_digitavel": "…",           // opcional
    "taxa": 350,
    "prazo_dias": 30
  },
  "parcelas": [                        // opcional: quando há mais de um vencimento/boleto
    { "vencimento": "2027-01-21", "valor": 30000, "forma": "boleto", "boleto_codigo": "123", "linha_digitavel": null },
    { "vencimento": "2027-02-20", "valor": 30000, "forma": "boleto", "boleto_codigo": "124", "linha_digitavel": null }
  ],
  "atualizado_em": "…"
}
```
O pedido em si (itens, produtos, entrega) **não** vai. `parcelas` é opcional: quem não usa ignora;
`vencimento`/`boleto` continuam trazendo o próximo vencimento em aberto e o boleto principal.

### `pagamento.registrado`
```json
{
  "ref": "jkgestao:pag:<id>",
  "titulo_ref": "diskchopp:tit:<uuid>",
  "valor": 20000,
  "data": "2026-12-28",
  "forma": "boleto|pix|dinheiro|cartao|transferencia|outro",
  "observacao": "Baixa do boleto 123",   // opcional
  "registrado_em": "…"
}
```
O dono do título, ao receber, lança o pagamento no próprio sistema (marcado como vindo da
ponte) e devolve um `titulo.upsert` com os novos `valor_pago` / `valor_aberto` / `situacao`.

### `pagamento.estornado`
```json
{ "ref": "jkgestao:pag:<id>", "titulo_ref": "…", "motivo": "…", "estornado_em": "…" }
```

### `titulo.cancelado`
```json
{ "ref": "diskchopp:tit:<uuid>", "versao": 8, "motivo": "…", "cancelado_em": "…" }
```

### `boleto.upsert`  (quem emite o boleto envia ao dono do título)
Boleto gerado num sistema (ex.: o JK GESTÃO, que controla os boletos) para um título de outro
(ex.: um pedido do DISK CHOPP). Vai **só para o dono do título**. Reenviado a cada mudança de situação.
```json
{
  "ref": "jkgestao:bol:<id>",            // estável: um boleto = uma ref
  "titulo_ref": "diskchopp:tit:<uuid>",  // título do destinatário
  "parcela": 0,                          // índice em "parcelas" do titulo.upsert (0 = primeira), opcional
  "numero_documento": "…", "nosso_numero": "000123", "banco": "341",
  "linha_digitavel": "34191.79001 …", "codigo_barras": "3419…",
  "emissao": "2026-12-28", "vencimento": "2027-01-27",
  "valor": 45000,
  "situacao": "emitido|pago|baixado|cancelado",
  "atualizado_em": "2026-12-28T12:00:00Z"   // o mais novo vale; mais antigo → ignorado
}
```
Como aplicar: guardar pela `ref` e mostrar no título/pedido. **Não altera valores nem registra pagamento**
(a baixa continua vindo por `pagamento.registrado`). Título que não é do destinatário → `ignorado`.
Não gera evento de volta.

## 4. Garantias (como cada sistema implementa)

1. **Caixa de saída (outbox)**: ao salvar pedido/pagamento, grave o evento numa tabela
   `ponte_saida` **na mesma transação**. Um processo envia, com novas tentativas
   (1 min, 5 min, 30 min, 2 h, depois a cada 6 h) e marca como enviado.
2. **Caixa de entrada (inbox)**: tabela `ponte_entrada` com o `id` do evento como chave única.
   Evento repetido → responde "ok, já processado" sem fazer nada.
3. **Sem eco**: o que chegou pela ponte não gera evento de volta, exceto o `titulo.upsert`
   que o dono reenvia após aplicar um pagamento.
4. **Vínculos**: tabela `ponte_vinculo (ref_externa, tipo, id_local)` para clientes,
   títulos e pagamentos dos outros sistemas.
5. **Conferência diária** (madrugada): chama `GET /titulos?desde=<última conferência>`
   dos outros sistemas e corrige diferenças; gera um relatório de divergências na tela.
6. **Tela "Ponte financeira"** (só administrador): situação de cada sistema conectado,
   últimos envios, erros, fila pendente, botão "reenviar" e lista de clientes sem vínculo
   para ligar manualmente.

## 5. Formas de pagamento

`boleto`, `pix`, `dinheiro`, `cartao`, `transferencia`, `outro`. Valor desconhecido: tratar como `outro`.

## 6. Particularidades de cada sistema

**DISK CHOPP** (`diskchopp`)
- Um título por pedido confirmado (`diskchopp:tit:<id do pedido>`). Valor total = venda + consignado
  já consumido (o consignado entra no título quando o cliente consome).
- Rascunho não gera título. Pedido cancelado ou excluído → `titulo.cancelado`.
- Pagamento recebido de outro sistema vira recebimento no pedido (usuário "Ponte financeira") e o
  título atualizado é reenviado logo em seguida.
- Títulos e produtos de outros sistemas não são importados no DISK CHOPP (resposta `ignorado`).
- Boletos emitidos no JK GESTÃO para os seus pedidos (`boleto.upsert`) aparecem no pedido, no quadro
  "Boletos emitidos", com linha digitável e situação.
- Cliente vindo de outro sistema é só ligado (CNPJ/CPF do mesmo tipo ou manualmente), nunca criado.
- Rotina diária às 03:17 (horário de Brasília) reenvia falhas e confere.

## 7. Testes mínimos

- Assinatura válida/inválida/expirada.
- Evento duplicado não duplica pagamento.
- `titulo.upsert` com versão antiga é ignorado.
- Pagamento lançado no JK GESTÃO baixa o pedido no DISK CHOPP e volta o título atualizado.
- Cancelamento de pedido cancela o título nos outros.
- Cliente casado por documento; sem documento vai para a lista de vínculo manual.
- Sistema fora do ar: eventos ficam na fila e são entregues quando volta.
- Boleto emitido para título de outro sistema chega ao dono, atualiza a situação e não volta.

## 8. Como ligar dois sistemas (passo a passo)

1. Gere uma senha secreta longa (40+ caracteres aleatórios). Ela não vai para o Git nem para o chat.
2. Na Vercel do **DISK CHOPP** (Settings → Environment Variables):
   - `PONTE_URL_JKGESTAO` = endereço do JK GESTÃO (ex.: `https://gestaojk-xi.vercel.app`)
   - `PONTE_SEGREDO_JKGESTAO` = a senha do passo 1
   - `CRON_SECRET` = outra senha longa (protege a rotina diária)
3. Na Vercel do **JK GESTÃO**: `PONTE_URL_DISKCHOPP` = endereço do DISK CHOPP e
   `PONTE_SEGREDO_DISKCHOPP` = a mesma senha do passo 1.
4. Republique os dois. No DISK CHOPP: Configurações → **Ponte financeira** → o cartão do sistema
   aparece "Conectado"; use **Enviar histórico completo** na primeira vez.
5. Repita para o Gestão Multi Empresas com outra senha (`..._MULTIEMPRESAS` / `..._DISKCHOPP`).
