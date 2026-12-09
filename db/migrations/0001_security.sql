-- ════════════════════════════════════════════════════════════════════
-- DISK CHOPP — segurança de dados
--  * papel sem privilégios `diskchopp_app`, assumido com SET LOCAL ROLE
--    em toda transação da aplicação (sujeito a RLS);
--  * RLS habilitado em todas as tabelas, negado por padrão;
--  * políticas por módulo/ação, baseadas nas permissões do usuário no banco;
--  * restrições de integridade (consignação, reservas sem sobreposição);
--  * livros contábeis/estoque/auditoria sem UPDATE/DELETE.
-- ════════════════════════════════════════════════════════════════════

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'diskchopp_app') THEN
    CREATE ROLE diskchopp_app NOLOGIN NOINHERIT;
  END IF;
END $$;
--> statement-breakpoint
GRANT diskchopp_app TO CURRENT_USER;
--> statement-breakpoint
-- Remove qualquer acesso padrão de papéis públicos (inclui anon/authenticated do Supabase).
REVOKE ALL ON SCHEMA app FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA app FROM anon';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA app FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA app FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA app FROM authenticated';
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO diskchopp_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO diskchopp_app;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app TO diskchopp_app;
--> statement-breakpoint
-- Livros imutáveis: correções são novos lançamentos vinculados.
REVOKE UPDATE, DELETE ON
  app.audit_log, app.stock_movements, app.container_movements, app.consignment_events,
  app.payment_allocations, app.cash_movements, app.revenue_entries, app.cogs_entries,
  app.equipment_movements, app.charge_adjustments, app.variant_price_history,
  app.customer_interactions
FROM diskchopp_app;
--> statement-breakpoint
REVOKE DELETE ON app.payments, app.charges, app.customers, app.users, app.roles, app.equipment,
  app.products, app.product_variants, app.consignment_lines, app.stock_counts, app.stock_count_lines,
  app.expenses, app.transfers, app.card_receivables
FROM diskchopp_app;
--> statement-breakpoint

-- ─────────────── Contexto da requisição ───────────────
CREATE OR REPLACE FUNCTION app.current_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN current_setting('app.ctx', true) = 'user'
              THEN nullif(current_setting('app.user_id', true), '')::uuid END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.is_system() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.ctx', true), '') = 'system'
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.has_perm(p text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.users u JOIN app.roles r ON r.id = u.role_id
    WHERE u.id = app.current_user_id() AND u.status = 'active' AND p = ANY (r.permissions)
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.has_any_perm(ps text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.users u JOIN app.roles r ON r.id = u.role_id
    WHERE u.id = app.current_user_id() AND u.status = 'active' AND r.permissions && ps
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.is_authenticated() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.users WHERE id = app.current_user_id() AND status = 'active')
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.user_role_id(uid uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT role_id FROM app.users WHERE id = uid
$$;
--> statement-breakpoint
-- Pedido atribuído ao usuário (entregador, tarefa de agenda ou serviço técnico).
CREATE OR REPLACE FUNCTION app.order_is_assigned(oid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.orders o WHERE o.id = oid AND o.driver_id = app.current_user_id())
      OR EXISTS (SELECT 1 FROM app.agenda_tasks t WHERE t.order_id = oid AND t.assigned_to = app.current_user_id() AND t.status <> 'cancelled')
      OR EXISTS (SELECT 1 FROM app.order_services s WHERE s.order_id = oid AND s.responsible_id = app.current_user_id())
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.customer_is_assigned(cid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.agenda_tasks t WHERE t.customer_id = cid AND t.assigned_to = app.current_user_id() AND t.status <> 'cancelled')
      OR EXISTS (SELECT 1 FROM app.orders o WHERE o.customer_id = cid AND o.driver_id = app.current_user_id())
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.equipment_is_assigned(eid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.equipment e WHERE e.id = eid AND e.responsible_user_id = app.current_user_id())
      OR EXISTS (SELECT 1 FROM app.agenda_tasks t WHERE t.equipment_id = eid AND t.assigned_to = app.current_user_id() AND t.status <> 'cancelled')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.has_perm(text), app.has_any_perm(text[]), app.is_authenticated(), app.user_role_id(uuid),
  app.order_is_assigned(uuid), app.customer_is_assigned(uuid), app.equipment_is_assigned(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.current_user_id(), app.is_system(), app.has_perm(text), app.has_any_perm(text[]),
  app.is_authenticated(), app.user_role_id(uuid), app.order_is_assigned(uuid), app.customer_is_assigned(uuid),
  app.equipment_is_assigned(uuid) TO diskchopp_app;
--> statement-breakpoint

-- ─────────────── Gerador de políticas ───────────────
-- read_expr: condição de leitura; write_expr: condição de INSERT/UPDATE/DELETE.
CREATE OR REPLACE FUNCTION app._apply_policies(tbl text, read_expr text, write_expr text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('DROP POLICY IF EXISTS p_read ON app.%I', tbl);
  EXECUTE format('DROP POLICY IF EXISTS p_insert ON app.%I', tbl);
  EXECUTE format('DROP POLICY IF EXISTS p_update ON app.%I', tbl);
  EXECUTE format('DROP POLICY IF EXISTS p_delete ON app.%I', tbl);
  EXECUTE format('CREATE POLICY p_read ON app.%I FOR SELECT TO diskchopp_app USING (%s)', tbl, read_expr);
  EXECUTE format('CREATE POLICY p_insert ON app.%I FOR INSERT TO diskchopp_app WITH CHECK (%s)', tbl, write_expr);
  EXECUTE format('CREATE POLICY p_update ON app.%I FOR UPDATE TO diskchopp_app USING (%s) WITH CHECK (%s)', tbl, write_expr, write_expr);
  EXECUTE format('CREATE POLICY p_delete ON app.%I FOR DELETE TO diskchopp_app USING (%s)', tbl, write_expr);
END $$;
--> statement-breakpoint
DO $$
DECLARE
  auth text := '(select app.is_authenticated())';
  sys text := '(select app.is_system())';
  order_read text := '((select app.has_perm(''orders.view'')) OR ((select app.has_perm(''orders.view_assigned'')) AND app.order_is_assigned(order_id)))';
  order_write text := '(select app.has_any_perm(array[''orders.create'',''orders.edit'',''orders.cancel'',''orders.dispatch'',''consignment.manage'',''pricing.recalculate'',''services.edit'',''equipment.edit'']))';
  fin_order_read text := '(select app.has_any_perm(array[''finance.view'',''orders.view'']))';
  fin_order_write text := '(select app.has_any_perm(array[''finance.payment_register'',''finance.payment_reverse'',''finance.edit'',''orders.create'',''orders.edit'',''orders.cancel'',''orders.dispatch'',''consignment.manage'',''pricing.recalculate'']))';
  pay_write text := '(select app.has_any_perm(array[''finance.payment_register'',''finance.payment_reverse'',''finance.edit'']))';
  fin_only_read text := '(select app.has_perm(''finance.view''))';
  fin_only_write text := '(select app.has_perm(''finance.edit''))';
  stock_read text := '(select app.has_any_perm(array[''stock.view'',''orders.view'',''customers.view'']))';
  stock_write text := '(select app.has_any_perm(array[''stock.move'',''stock.approve'',''orders.create'',''orders.edit'',''orders.cancel'',''orders.dispatch'',''consignment.manage'']))';
BEGIN
  -- Autenticação: somente contexto de sistema (rotinas servidoras de login/sessão).
  PERFORM app._apply_policies('auth_credentials', sys, sys);
  PERFORM app._apply_policies('sessions', sys, sys);
  PERFORM app._apply_policies('invitations', sys, sys);
  PERFORM app._apply_policies('login_attempts', sys, sys);

  PERFORM app._apply_policies('users', sys || ' OR ' || auth,
    sys || ' OR (select app.has_perm(''users.admin'')) OR (id = app.current_user_id() AND role_id = app.user_role_id(app.current_user_id()) AND status = ''active'')');
  PERFORM app._apply_policies('roles', sys || ' OR ' || auth, sys || ' OR (select app.has_perm(''users.admin''))');
  PERFORM app._apply_policies('audit_log', sys || ' OR (select app.has_perm(''audit.view''))', sys || ' OR ' || auth);
  PERFORM app._apply_policies('idempotency_keys', sys || ' OR ' || auth, sys || ' OR ' || auth);

  PERFORM app._apply_policies('company_settings', sys || ' OR ' || auth, sys || ' OR (select app.has_perm(''settings.edit''))');
  PERFORM app._apply_policies('financial_accounts', '(select app.has_any_perm(array[''finance.view'',''finance.payment_register'',''orders.view'',''consignment.manage'',''settings.view'']))', sys || ' OR (select app.has_any_perm(array[''finance.edit'',''settings.edit'']))');
  PERFORM app._apply_policies('finance_categories', '(select app.has_any_perm(array[''finance.view'',''settings.view'']))', sys || ' OR (select app.has_any_perm(array[''finance.edit'',''settings.edit'']))');

  -- Clientes e CRM
  PERFORM app._apply_policies('customers',
    '((select app.has_any_perm(array[''customers.view'',''orders.view''])) OR ((select app.has_perm(''orders.view_assigned'')) AND app.customer_is_assigned(id)))',
    '(select app.has_any_perm(array[''customers.edit'',''orders.create'',''orders.edit'',''customers.merge'']))');
  PERFORM app._apply_policies('customer_interactions', '(select app.has_any_perm(array[''customers.view'']))', '(select app.has_any_perm(array[''customers.edit'',''agenda.execute'']))');
  PERFORM app._apply_policies('crm_tasks', '(select app.has_any_perm(array[''customers.view'',''agenda.view'']))', '(select app.has_any_perm(array[''customers.edit'',''agenda.edit'']))');
  PERFORM app._apply_policies('customer_prices', '(select app.has_any_perm(array[''customers.view'',''orders.view'',''orders.create'']))', '(select app.has_perm(''customers.prices''))');

  -- Catálogo
  PERFORM app._apply_policies('products', auth, '(select app.has_perm(''products.edit''))');
  PERFORM app._apply_policies('product_variants', '(select app.has_any_perm(array[''products.view'',''orders.view'',''orders.create'',''stock.view'']))', '(select app.has_perm(''products.edit''))');
  PERFORM app._apply_policies('variant_price_history', '(select app.has_any_perm(array[''products.view'']))', '(select app.has_perm(''products.edit''))');
  PERFORM app._apply_policies('technical_services', auth, '(select app.has_perm(''services.edit''))');

  -- Equipamentos
  PERFORM app._apply_policies('equipment',
    '((select app.has_any_perm(array[''equipment.view'',''orders.view''])) OR ((select app.has_perm(''orders.view_assigned'')) AND app.equipment_is_assigned(id)))',
    '(select app.has_any_perm(array[''equipment.edit'',''orders.create'',''orders.edit'',''orders.cancel'',''orders.dispatch'']))');
  PERFORM app._apply_policies('equipment_movements', '(select app.has_any_perm(array[''equipment.view'',''orders.view'']))', '(select app.has_any_perm(array[''equipment.edit'',''orders.create'',''orders.edit'',''orders.cancel'',''orders.dispatch'']))');
  PERFORM app._apply_policies('equipment_reservations', '(select app.has_any_perm(array[''equipment.view'',''orders.view'',''orders.create'']))', '(select app.has_any_perm(array[''equipment.edit'',''orders.create'',''orders.edit'',''orders.cancel'',''orders.dispatch'']))');

  -- Pedidos e consignação
  PERFORM app._apply_policies('orders',
    '((select app.has_perm(''orders.view'')) OR ((select app.has_perm(''orders.view_assigned'')) AND app.order_is_assigned(id)))', order_write);
  PERFORM app._apply_policies('order_items', order_read, order_write);
  PERFORM app._apply_policies('order_services', order_read, order_write);
  PERFORM app._apply_policies('order_equipment', order_read, order_write);
  PERFORM app._apply_policies('consignment_lines', '(select app.has_any_perm(array[''orders.view'',''consignment.manage'',''finance.view'']))', order_write);
  PERFORM app._apply_policies('consignment_events', '(select app.has_any_perm(array[''orders.view'',''consignment.manage'',''finance.view'']))', order_write);

  -- Financeiro (logística não tem nenhuma das permissões de leitura)
  PERFORM app._apply_policies('charges', fin_order_read, fin_order_write);
  PERFORM app._apply_policies('charge_adjustments', fin_order_read, fin_order_write);
  PERFORM app._apply_policies('revenue_entries', fin_order_read, fin_order_write);
  PERFORM app._apply_policies('cogs_entries', fin_order_read, fin_order_write);
  PERFORM app._apply_policies('payments', fin_order_read, pay_write);
  PERFORM app._apply_policies('payment_allocations', fin_order_read, pay_write || ' OR ' || fin_order_write);
  PERFORM app._apply_policies('card_receivables', fin_only_read, pay_write);
  PERFORM app._apply_policies('cash_movements', fin_only_read, pay_write);
  PERFORM app._apply_policies('expenses', fin_only_read, fin_only_write);
  PERFORM app._apply_policies('transfers', fin_only_read, fin_only_write);

  -- Estoque
  PERFORM app._apply_policies('stock_movements', stock_read, stock_write);
  PERFORM app._apply_policies('container_movements', stock_read, stock_write);
  PERFORM app._apply_policies('stock_counts', '(select app.has_perm(''stock.view''))', '(select app.has_any_perm(array[''stock.count'',''stock.approve'']))');
  PERFORM app._apply_policies('stock_count_lines', '(select app.has_perm(''stock.view''))', '(select app.has_any_perm(array[''stock.count'',''stock.approve'']))');

  -- Agenda e rotas
  PERFORM app._apply_policies('agenda_tasks',
    '((select app.has_perm(''agenda.view'')) OR ((select app.has_perm(''agenda.execute'')) AND assigned_to = app.current_user_id()))',
    '((select app.has_any_perm(array[''agenda.edit'',''orders.create'',''orders.edit'',''orders.cancel'',''orders.dispatch'',''customers.edit'',''services.edit'',''equipment.edit''])) OR ((select app.has_perm(''agenda.execute'')) AND assigned_to = app.current_user_id()))');
  PERFORM app._apply_policies('routes',
    '((select app.has_perm(''agenda.view'')) OR ((select app.has_perm(''agenda.execute'')) AND driver_id = app.current_user_id()))',
    '((select app.has_perm(''agenda.edit'')) OR ((select app.has_perm(''agenda.execute'')) AND driver_id = app.current_user_id()))');
END $$;
--> statement-breakpoint

-- ─────────────── Integridade ───────────────
ALTER TABLE app.equipment_reservations
  ADD CONSTRAINT equipment_reservations_no_overlap
  EXCLUDE USING gist (equipment_id WITH =, period WITH &&) WHERE (status = 'active');
--> statement-breakpoint
ALTER TABLE app.consignment_lines
  ADD CONSTRAINT consignment_quantities_ck CHECK (
    delivered >= 0 AND consumed >= 0 AND returned_ok >= 0 AND returned_loss >= 0 AND empties_returned >= 0
    AND consumed + returned_ok + returned_loss <= delivered
  );
--> statement-breakpoint
ALTER TABLE app.order_items ADD CONSTRAINT order_items_qty_ck CHECK (quantity > 0 AND liters > 0 AND barrel_cents >= 0);
--> statement-breakpoint
ALTER TABLE app.order_items ADD CONSTRAINT order_items_modality_ck CHECK (modality IN ('sale','consignment','bonus'));
--> statement-breakpoint
ALTER TABLE app.orders ADD CONSTRAINT orders_status_ck CHECK (status IN ('draft','confirmed','dispatched','delivered','closed','cancelled'));
--> statement-breakpoint
ALTER TABLE app.payments ADD CONSTRAINT payments_amount_ck CHECK ((status = 'reversal' AND amount_cents < 0) OR (status <> 'reversal' AND amount_cents > 0));
--> statement-breakpoint
ALTER TABLE app.charges ADD CONSTRAINT charges_amount_ck CHECK (amount_cents >= 0);
--> statement-breakpoint
ALTER TABLE app.cash_movements ADD CONSTRAINT cash_movements_amount_ck CHECK (amount_cents > 0 AND direction IN ('in','out'));
--> statement-breakpoint
CREATE UNIQUE INDEX payments_single_reversal_uq ON app.payments (reversal_of_id) WHERE reversal_of_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX count_adjustment_uq ON app.stock_movements (count_id, variant_id) WHERE kind = 'count_adjustment';
