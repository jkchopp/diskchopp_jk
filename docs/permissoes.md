# Matriz de permissões

As permissões são verificadas **no servidor**, em duas camadas:

1. **Serviços de domínio** (`requirePerm` / `requireAny` em `src/server/services/*`): toda ação e consulta valida a permissão antes de abrir a transação.
2. **PostgreSQL RLS** (`db/migrations/0001_security.sql`), com negação por padrão:
   - cada transação assume o papel sem privilégios `diskchopp_app` e define `app.user_id`;
   - as políticas consultam `app.has_perm()` / `app.has_any_perm()`, que leem o perfil do usuário ativo;
   - usuário inativo ou sem contexto não lê nem grava nada.

O menu e os botões apenas refletem essas permissões; esconder um botão não é a proteção.

Perfis marcados com **(MFA)** são privilegiados. Com `AUTH_PROVIDER=supabase` e `REQUIRE_MFA_PRIVILEGED=true`, o acesso exige TOTP (nível AAL2) antes de qualquer página.

Os perfis padrão abaixo podem ser alterados em **Configurações → Perfis**. Perfis novos podem ser criados com qualquer combinação. O próprio usuário não pode trocar o próprio perfil nem se desativar.

| Permissão | Descrição | Administração (MFA) | Comercial | Financeiro (MFA) | Estoque | Logística e técnico |
|---|---|:-:|:-:|:-:|:-:|:-:|
| `dashboard.view` | Ver dashboard | ✔ | ✔ | ✔ | ✔ |  |
| `orders.view` | Ver todos os pedidos | ✔ | ✔ | ✔ | ✔ |  |
| `orders.view_assigned` | Ver pedidos/tarefas atribuídos a si |  |  |  |  | ✔ |
| `orders.create` | Criar pedidos | ✔ | ✔ |  |  |  |
| `orders.edit` | Editar pedidos | ✔ | ✔ |  |  |  |
| `orders.cancel` | Cancelar/excluir pedidos | ✔ | ✔ |  |  |  |
| `orders.dispatch` | Registrar expedição e entrega | ✔ |  |  | ✔ | ✔ |
| `orders.export` | Baixar PDF e exportar pedidos | ✔ | ✔ | ✔ |  |  |
| `orders.view_costs` | Ver custos, margem e valor patrimonial | ✔ | ✔ | ✔ |  |  |
| `pricing.manual` | Informar preço manual no item | ✔ | ✔ |  |  |  |
| `pricing.below_margin` | Negociar abaixo da margem mínima | ✔ |  |  |  |  |
| `pricing.recalculate` | Recalcular pedido confirmado | ✔ |  |  |  |  |
| `customers.view` | Ver clientes | ✔ | ✔ | ✔ |  |  |
| `customers.edit` | Criar/editar clientes e CRM | ✔ | ✔ |  |  |  |
| `customers.prices` | Editar preços negociados | ✔ | ✔ |  |  |  |
| `customers.merge` | Mesclar clientes duplicados | ✔ |  |  |  |  |
| `customers.registry_lookup` | Consultar CNPJ na base externa (CNPJá) | ✔ | ✔ |  |  |  |
| `customers.registry_paid` | Consultas de CNPJ com custo extra (dados fiscais e atualização online) | ✔ |  |  |  |  |
| `products.view` | Ver produtos | ✔ | ✔ | ✔ | ✔ |  |
| `products.edit` | Criar/editar produtos e preços padrão | ✔ |  |  |  |  |
| `services.view` | Ver serviços técnicos | ✔ | ✔ |  |  | ✔ |
| `services.edit` | Cadastrar serviços e registrar execução | ✔ |  |  |  |  |
| `equipment.view` | Ver equipamentos | ✔ | ✔ |  | ✔ | ✔ |
| `equipment.edit` | Cadastrar e movimentar equipamentos | ✔ |  |  | ✔ |  |
| `stock.view` | Ver estoque | ✔ | ✔ |  | ✔ |  |
| `stock.move` | Registrar entradas, perdas e devoluções | ✔ |  |  | ✔ |  |
| `stock.count` | Abrir e registrar contagens | ✔ |  |  | ✔ |  |
| `stock.approve` | Aprovar ajustes e contagens | ✔ |  |  | ✔ |  |
| `consignment.manage` | Registrar consumo/devolução de consignados | ✔ | ✔ | ✔ | ✔ |  |
| `finance.view` | Ver finanças | ✔ |  | ✔ |  |  |
| `finance.payment_register` | Registrar pagamentos | ✔ |  | ✔ |  |  |
| `finance.payment_reverse` | Estornar pagamentos | ✔ |  | ✔ |  |  |
| `finance.edit` | Lançar despesas, transferências e contas | ✔ |  | ✔ |  |  |
| `finance.export` | Exportar dados financeiros | ✔ |  | ✔ |  |  |
| `agenda.view` | Ver agenda completa | ✔ | ✔ |  | ✔ |  |
| `agenda.edit` | Criar/editar tarefas e rotas | ✔ |  |  |  |  |
| `agenda.execute` | Registrar realização de tarefas atribuídas | ✔ |  |  |  | ✔ |
| `reports.view` | Ver relatórios | ✔ | ✔ | ✔ | ✔ |  |
| `reports.export` | Exportar relatórios | ✔ |  | ✔ |  |  |
| `settings.view` | Ver configurações | ✔ |  | ✔ |  |  |
| `settings.edit` | Editar configurações da empresa | ✔ |  |  |  |  |
| `users.admin` | Administrar usuários e permissões | ✔ |  |  |  |  |
| `audit.view` | Ver trilha de auditoria | ✔ |  |  |  |  |


## Regras complementares

- **Logística e técnico**:
  - vê apenas pedidos e tarefas atribuídos a si (`orders.view_assigned`, aplicado também na RLS);
  - a página inicial é `/agenda/motorista`;
  - o PDF do pedido omite valores recebidos.
- **Custos, margem e valor patrimonial** (`orders.view_costs`):
  - sem essa permissão, o servidor remove custo por litro, margem e valor patrimonial das respostas, inclusive em listas de produtos e relatórios;
  - as colunas restritas não aparecem no relatório nem no CSV/PDF exportado.
- **Exportações**:
  - relatórios exigem `reports.export`;
  - finanças exigem `finance.export`;
  - pedidos exigem `orders.export`;
  - toda exportação gera registro `report.export` na auditoria e responde com `Cache-Control: private, no-store`.
- **Abaixo da margem mínima** (`pricing.below_margin`): sem a permissão, o pedido não é confirmado. Com ela, o motivo é obrigatório e fica auditado.
- **Estorno de pagamento** (`finance.payment_reverse`): exige motivo e mantém o pagamento original, criando o lançamento inverso.
- **Perfis de demonstração**: só funcionam com `AUTH_PROVIDER=local`, `DEMO_MODE=true` e fora de produção (`NODE_ENV`/`VERCEL_ENV` ≠ production).
