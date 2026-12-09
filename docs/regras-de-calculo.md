# Regras de cálculo

Todo cálculo monetário usa **inteiros** e arredondamento *half-up* em `BigInt`. O código fica em `src/domain/money.ts`.

| Grandeza | Unidade armazenada | Exemplo |
|---|---|---|
| Valores em reais | centavos (`Cents`) | R$ 300,00 → `30000` |
| Preço e custo por litro | 4 casas decimais (`E4`) | R$ 10,0000/L → `100000` |
| Percentuais e taxas | pontos-base (`bps`) | 20% → `2000` |

Datas usam o fuso `America/Sao_Paulo`. Os campos `datetime-local` são convertidos no servidor.

## 1. Motor de preços (`src/domain/pricing.ts`)

O preço de cada item segue a **ordem de prioridade** abaixo:

1. **Manual**: informado no item. Exige a permissão `pricing.manual`.
2. **Cliente + produto + litragem** (`customer_variant`).
3. **Cliente + produto, por litro**, para as litragens selecionadas (`customer_product`).
4. **Tabela padrão da variante**, conforme o tipo de cliente: *fixo* ou *evento*.
5. Sem nenhuma regra, o item fica **sem preço** e o pedido não pode ser confirmado.

**Bases de preço:**
- `barril = round(preço_litro_E4 × litros / 100)` em centavos.
- `preço_litro_E4 = round(barril × 100 / litros)`.
- O valor que o usuário edita é preservado como origem; a outra base é derivada.

**Bonificação:**
- cobrança zero (origem `bonus`);
- o preço de referência fica gravado apenas como informação;
- o custo é registrado.

**Fotografia comercial:**
- Na confirmação, cada item grava preço, custo, origem e a regra aplicada (`customer_price:<id>@v<versão>` ou `variant:<id>@v<versão>:<tipo>`).
- Mudanças posteriores de tabela **não alteram** pedidos confirmados.
- Só `pricing.recalculate` pode recalcular um pedido confirmado. Exige motivo e fica na auditoria.

**Preços negociados:**
- São versionados com início e fim de vigência.
- Encerrar ou substituir um preço gera histórico; a edição em lote cria uma versão por produto/litragem.

## 2. Margem

- Fórmulas:
  - `margem = (receita − custo) / receita`;
  - `markup = (receita − custo) / custo`.
- Custo do item: `custo_litro_E4 × litros × quantidade`.
- A receita considera a parcela do desconto atribuída ao item, proporcional ao subtotal de venda.
- **Margem mínima:** 20% por padrão (`Configurações → Empresa`, `minMarginBps`).
- Item de venda ou consignação **abaixo da margem mínima**:
  - bloqueia a confirmação;
  - com `pricing.below_margin`, confirma mediante motivo por item, que fica gravado.
- Receita zero com custo positivo conta como abaixo da margem.

## 3. Totais do pedido (`src/domain/order-totals.ts`)

| Componente | Entra no total exigível? |
|---|---|
| Itens em **venda** | Sim (`barril × quantidade`) |
| Itens em **consignação** | Não: é valor *potencial*; vira cobrança só após o consumo |
| Itens em **bonificação** | Não (zero); o custo é registrado |
| **Serviços técnicos** cobrados | Sim, uma única vez. Um acréscimo que duplique um serviço é rejeitado |
| **Acréscimos** identificados e **taxa de entrega** | Sim |
| **Desconto** (R$ ou %) | Subtrai, sobre a base escolhida: produtos, produtos + serviços, ou total. Nunca excede a base |

```
total exigível = venda + serviços cobrados + acréscimos + entrega − desconto
```

Quantidades são inteiras e positivas, e preços não podem ser negativos.

## 4. Estoque (`src/server/services/stock.ts`)

O estoque é um livro de movimentos (`stock_movements`) com dois deltas:

- `physical_delta`: saldo físico;
- `reserved_delta`: reservas de pedidos.

| Evento | Físico | Reservado |
|---|---|---|
| Confirmação do pedido (venda/consignação/bonificação) | — | +q |
| Expedição | −q | −q |
| Devolução de consignado em bom estado | +q | — |
| Devolução com perda | — (barril não volta; custo lançado como perda) | — |
| Entrada, perda, ajuste manual | ±q (com motivo) | — |
| Ajuste por contagem aprovada | diferença | — |

- `disponível = físico − reservado`.
- Saldo físico ou disponível negativo **não bloqueia** a operação. O caso aparece em *Estoque → Saldos* com o pedido que o causou.
- **Contagem:**
  - fluxo `aberta → enviada → aprovada | cancelada`;
  - a divergência é `contado − saldo no corte`;
  - toda divergência exige justificativa;
  - a aprovação (`stock.approve`) gera um ajuste idempotente por item.
- **Vasilhames:** o saldo por cliente é a soma de *entregues − vazios recolhidos*.

## 5. Consignação (`src/domain/consignment.ts`)

- `pendente = entregue − consumido − devolvido_ok − devolvido_perda`.
- Eventos:
  - consumo;
  - devolução OK;
  - devolução com perda;
  - vazio recolhido;
  - correções negativas, que nunca podem deixar quantidade < 0.
- Restrições:
  - a soma das baixas nunca passa do entregue;
  - vazios recolhidos ≤ consumidos.
- Cada **consumo** gera uma cobrança (`consumo × preço da fotografia`). Esse é o único momento em que a consignação vira valor exigível e receita.

## 6. Pagamentos (`src/domain/payments.ts`)

- **Situação financeira** do pedido, com `devido` = cobranças ativas e `pago` = alocações líquidas de estornos:
  - `nada devido`;
  - `em aberto`;
  - `parcial`;
  - `pago`;
  - `excedente`.
- **Alocação:**
  - o recebimento quita primeiro a cobrança indicada, depois as mais antigas;
  - a sobra fica como *excedente a regularizar*.
- **Crédito**, com política editável em Configurações (padrão abaixo):
  - Parcelas sem juros:
    - até 2x quando a base é menor que R$ 1.000,00;
    - até 3x a partir de R$ 1.000,00.
  - Até 6x com juros da máquina repassados: 3x 4,5% · 4x 6% · 5x 7,5% · 6x 9%. Os juros são calculados sobre a base.
  - Taxa da operadora sobre o total cobrado: 1x 2,99% · 2–3x 3,49% · 4–6x 3,99%. Débito: 1,39%.
  - `líquido previsto = total cobrado − taxa`.
  - Parcelas: o total é dividido igualmente e a diferença de centavos vai para a 1ª parcela.
  - Taxa ou juros sem cadastro deixam a simulação **pendente**, e o pagamento não é aceito com juros desconhecidos.
  - Liquidação da operadora: crédito D+30, débito D+1. Gera *recebíveis de cartão*, baixados em *Finanças → Cartões*.
- **Boleto:** vencimento em dias corridos, conforme configuração.
- **Estorno:**
  - cria lançamento inverso (valor negativo) e realoca negativamente as cobranças;
  - o original fica marcado como `estornado`;
  - nada é apagado.
- **Idempotência:** confirmar, expedir, receber, estornar e transferir aceitam `idempotencyKey`, e repetições retornam o mesmo resultado.

## 7. Encerramento do pedido

Um pedido só pode ser **encerrado** quando:

1. foi entregue;
2. não há saldo exigível em aberto nem excedente a regularizar;
3. não há barris consignados pendentes;
4. todo equipamento temporário foi recolhido;
5. não há tarefas de agenda em aberto.

Os bloqueios aparecem na aba *Resumo* do pedido.

## 8. Indicadores: data-base de cada métrica (`src/server/services/metrics.ts`)

Dashboard, relatórios e listas filtradas usam as **mesmas consultas**, para que os totais fechem.

| Métrica | Data-base |
|---|---|
| Vendas confirmadas, litros, ticket médio | Data do pedido; status confirmado em diante |
| Receita reconhecida | Expedição (venda/serviços) ou consumo (consignação) |
| Custo do produto (CMV) | Mesma data do reconhecimento da receita; bonificação na expedição |
| Recebimentos em caixa | Data do recebimento, líquido de estornos |
| A receber | Posição atual das cobranças ativas (filtro por vencimento) |
| Despesas | Competência |

## 9. Rotas (`src/domain/routing.ts`)

- Paradas sem coordenadas ficam fora do cálculo e são marcadas para correção de endereço.
- Paradas **travadas** mantêm a posição.
- A heurística parte do vizinho mais próximo, preferindo janelas que vencem antes, e aplica melhorias 2-opt e realocação:
  - penaliza fortemente atraso em janela obrigatória;
  - entre as ordens viáveis, minimiza a distância (haversine × fator de via).
- Reordenação manual recalcula os horários sem reordenar.
