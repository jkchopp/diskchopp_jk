-- Ponte financeira: troca de clientes, títulos e pagamentos com os outros sistemas da JK.
-- Contrato: docs/ponte-financeira.md

-- Diário de mudanças (outbox). Gatilhos gravam aqui NA MESMA transação da alteração;
-- o conteúdo do evento é montado na hora do envio (sempre o estado mais recente).
CREATE TABLE IF NOT EXISTS app.ponte_saida (
  id bigserial PRIMARY KEY,
  tipo text NOT NULL CHECK (tipo IN ('cliente','titulo','pagamento')),
  entidade_id uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ponte_saida_ent_idx ON app.ponte_saida (tipo, entidade_id);
--> statement-breakpoint
-- Um registro por sistema de destino: até onde do diário já foi entregue, falhas e conferência.
CREATE TABLE IF NOT EXISTS app.ponte_destino (
  sigla text PRIMARY KEY,
  cursor bigint NOT NULL DEFAULT 0,
  ultimo_envio_em timestamptz,
  ultimo_sucesso_em timestamptz,
  ultimo_erro text,
  falhas integer NOT NULL DEFAULT 0,
  proxima_tentativa_em timestamptz,
  conferido_ate timestamptz,
  ultima_conferencia jsonb
);
--> statement-breakpoint
-- Eventos recebidos (evita processar duas vezes).
CREATE TABLE IF NOT EXISTS app.ponte_entrada (
  evento_id text PRIMARY KEY,
  origem text NOT NULL,
  tipo text NOT NULL,
  recebido_em timestamptz NOT NULL DEFAULT now(),
  resultado text NOT NULL,
  mensagem text NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ponte_entrada_recebido_idx ON app.ponte_entrada (recebido_em DESC);
--> statement-breakpoint
-- Ligação entre registros dos outros sistemas e os daqui.
CREATE TABLE IF NOT EXISTS app.ponte_vinculo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  origem text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('cliente','titulo','pagamento')),
  ref_externa text NOT NULL UNIQUE,
  id_local uuid,
  resumo jsonb NOT NULL DEFAULT '{}'::jsonb,
  ignorado boolean NOT NULL DEFAULT false,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ponte_vinculo_local_idx ON app.ponte_vinculo (tipo, id_local);
--> statement-breakpoint
-- Erros por evento (recusados pelo outro lado ou que não puderam ser aplicados aqui).
CREATE TABLE IF NOT EXISTS app.ponte_erro (
  id bigserial PRIMARY KEY,
  sentido text NOT NULL CHECK (sentido IN ('envio','recebimento')),
  sistema text NOT NULL,
  tipo text NOT NULL,
  entidade_id uuid,
  evento_id text,
  mensagem text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  resolvido_em timestamptz
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.ponte_config (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  conta_baixas_id uuid REFERENCES app.financial_accounts(id),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.ponte_saida, app.ponte_destino, app.ponte_entrada, app.ponte_vinculo, app.ponte_erro, app.ponte_config TO diskchopp_app;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE app.ponte_saida_id_seq, app.ponte_erro_id_seq TO diskchopp_app;
--> statement-breakpoint
DO $$
DECLARE
  t text;
  acc text := '((select app.is_system()) OR (select app.has_any_perm(array[''settings.edit'',''ponte.sync''])))';
BEGIN
  FOREACH t IN ARRAY array['ponte_saida','ponte_destino','ponte_entrada','ponte_vinculo','ponte_erro','ponte_config'] LOOP
    PERFORM app._apply_policies(t, acc, acc);
  END LOOP;
END $$;
--> statement-breakpoint
-- Gatilho: anota no diário. SECURITY DEFINER para gravar independente do perfil de quem alterou.
CREATE OR REPLACE FUNCTION app.ponte_anotar(p_tipo text, p_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS $$
  INSERT INTO app.ponte_saida (tipo, entidade_id) SELECT p_tipo, p_id WHERE p_id IS NOT NULL;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.ponte_tg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  v_order uuid;
BEGIN
  IF TG_TABLE_NAME = 'customers' THEN
    PERFORM app.ponte_anotar('cliente', NEW.id);
  ELSIF TG_TABLE_NAME = 'orders' THEN
    -- Rascunho não gera título; pedido que sai do rascunho/muda/cancela/exclui gera.
    IF NEW.status <> 'draft' OR (TG_OP = 'UPDATE' AND OLD.status <> 'draft') THEN
      PERFORM app.ponte_anotar('titulo', NEW.id);
    END IF;
  ELSIF TG_TABLE_NAME = 'charges' THEN
    PERFORM app.ponte_anotar('titulo', NEW.order_id);
  ELSIF TG_TABLE_NAME = 'payments' THEN
    PERFORM app.ponte_anotar('pagamento', NEW.id);
    PERFORM app.ponte_anotar('titulo', NEW.order_id);
  ELSIF TG_TABLE_NAME = 'payment_allocations' THEN
    SELECT order_id INTO v_order FROM app.charges WHERE id = NEW.charge_id;
    PERFORM app.ponte_anotar('titulo', v_order);
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ponte_anotar(text, uuid), app.ponte_tg() FROM PUBLIC;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ponte_tg ON app.customers;
--> statement-breakpoint
CREATE TRIGGER ponte_tg AFTER INSERT OR UPDATE ON app.customers FOR EACH ROW EXECUTE FUNCTION app.ponte_tg();
--> statement-breakpoint
DROP TRIGGER IF EXISTS ponte_tg ON app.orders;
--> statement-breakpoint
CREATE TRIGGER ponte_tg AFTER INSERT OR UPDATE ON app.orders FOR EACH ROW EXECUTE FUNCTION app.ponte_tg();
--> statement-breakpoint
DROP TRIGGER IF EXISTS ponte_tg ON app.charges;
--> statement-breakpoint
CREATE TRIGGER ponte_tg AFTER INSERT OR UPDATE ON app.charges FOR EACH ROW EXECUTE FUNCTION app.ponte_tg();
--> statement-breakpoint
DROP TRIGGER IF EXISTS ponte_tg ON app.payments;
--> statement-breakpoint
CREATE TRIGGER ponte_tg AFTER INSERT OR UPDATE ON app.payments FOR EACH ROW EXECUTE FUNCTION app.ponte_tg();
--> statement-breakpoint
DROP TRIGGER IF EXISTS ponte_tg ON app.payment_allocations;
--> statement-breakpoint
CREATE TRIGGER ponte_tg AFTER INSERT ON app.payment_allocations FOR EACH ROW EXECUTE FUNCTION app.ponte_tg();
