# Ponte financeira — DISK CHOPP ⇄ JK GESTÃO ⇄ Gestão Multi Empresas

Contrato único que os três sistemas implementam. Cada sistema mantém seus próprios dados
(pedidos, itens, estoque ficam onde estão); a ponte troca **apenas a parte financeira**:
clientes, títulos a receber (valor, pago, em aberto, vencimento, boleto) e pagamentos.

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
- **Cliente**: identificado pelo CNPJ/CPF (só dígitos). Sem documento → vínculo manual, guardado.

## 2. Transporte e segurança

- HTTPS, servidor → servidor. **Nunca** chamar a ponte do navegador.
- Cada sistema expõe:
  - `POST /api/ponte/v1/eventos` — recebe um lote de eventos.
  - `GET  /api/ponte/v1/titulos?desde=<ISO8601>&cursor=<opaco>` — lista títulos alterados (conferência).
- Autenticação por **HMAC-SHA256** com segredo compartilhado por par de sistemas:
  - Cabeçalhos: `X-Ponte-Origem`, `X-Ponte-Timestamp` (epoch em segundos), `X-Ponte-Assinatura`
    = hex(HMAC_SHA256(segredo, `${timestamp}.${corpo_bruto}`)).
  - Rejeitar se o timestamp tiver mais de 5 minutos de diferença ou a assinatura não bater
    (comparação em tempo constante).
- Segredos e URLs só em variáveis de ambiente do servidor:
  `PONTE_SEGREDO_<SIGLA>`, `PONTE_URL_<SIGLA>` (ex.: `PONTE_SEGREDO_JKGESTAO`).
  Nunca no Git, no navegador, em PDFs, em logs ou em mensagens de erro.
- Logs da ponte: só ids, tipo de evento e resultado. Sem nome, documento, telefone ou valores
  de clientes.
- Respostas: `200` lote processado (com resultado por evento), `401` assinatura inválida,
  `400` formato inválido, `5xx` tente de novo.

## 3. Eventos

Lote: `{ "eventos": [Evento, ...] }` (máx. 100 por lote).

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

### `cliente.upsert`
```json
{
  "ref": "diskchopp:cli:<uuid>",
  "documento": "12345678000190",     // CNPJ/CPF só dígitos, ou null
  "nome": "Razão social ou nome",
  "nome_fantasia": "…",              // opcional
  "telefone": "…",                   // opcional
  "email": "…",                      // opcional
  "tipo": "ponto_fixo|eventual",     // opcional
  "atualizado_em": "…"
}
```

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
  "atualizado_em": "…"
}
```
O pedido em si (itens, produtos, entrega) **não** vai.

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

## 5. Testes mínimos

- Assinatura válida/inválida/expirada.
- Evento duplicado não duplica pagamento.
- `titulo.upsert` com versão antiga é ignorado.
- Pagamento lançado no JK GESTÃO baixa o pedido no DISK CHOPP e volta o título atualizado.
- Cancelamento de pedido cancela o título nos outros.
- Cliente casado por documento; sem documento vai para a lista de vínculo manual.
- Sistema fora do ar: eventos ficam na fila e são entregues quando volta.
