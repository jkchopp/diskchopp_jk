-- Ponte: cadastros em tempo real (clientes completos e produtos com preços).
-- O DISK CHOPP é o sistema principal desses cadastros; os outros sistemas criam/atualizam a partir dele.
ALTER TABLE app.ponte_saida DROP CONSTRAINT IF EXISTS ponte_saida_tipo_check;
--> statement-breakpoint
ALTER TABLE app.ponte_saida ADD CONSTRAINT ponte_saida_tipo_check CHECK (tipo IN ('cliente','titulo','pagamento','produto'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.ponte_tg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  v_order uuid;
BEGIN
  IF TG_TABLE_NAME = 'customers' THEN
    PERFORM app.ponte_anotar('cliente', NEW.id);
  ELSIF TG_TABLE_NAME = 'customer_prices' THEN
    -- Preço especial do cliente faz parte do cadastro do cliente.
    PERFORM app.ponte_anotar('cliente', CASE WHEN TG_OP = 'DELETE' THEN OLD.customer_id ELSE NEW.customer_id END);
  ELSIF TG_TABLE_NAME = 'products' THEN
    PERFORM app.ponte_anotar('produto', NEW.id);
  ELSIF TG_TABLE_NAME = 'product_variants' THEN
    PERFORM app.ponte_anotar('produto', CASE WHEN TG_OP = 'DELETE' THEN OLD.product_id ELSE NEW.product_id END);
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
REVOKE ALL ON FUNCTION app.ponte_tg() FROM PUBLIC;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ponte_tg ON app.customer_prices;
--> statement-breakpoint
CREATE TRIGGER ponte_tg AFTER INSERT OR UPDATE OR DELETE ON app.customer_prices FOR EACH ROW EXECUTE FUNCTION app.ponte_tg();
--> statement-breakpoint
DROP TRIGGER IF EXISTS ponte_tg ON app.products;
--> statement-breakpoint
CREATE TRIGGER ponte_tg AFTER INSERT OR UPDATE ON app.products FOR EACH ROW EXECUTE FUNCTION app.ponte_tg();
--> statement-breakpoint
DROP TRIGGER IF EXISTS ponte_tg ON app.product_variants;
--> statement-breakpoint
CREATE TRIGGER ponte_tg AFTER INSERT OR UPDATE OR DELETE ON app.product_variants FOR EACH ROW EXECUTE FUNCTION app.ponte_tg();
