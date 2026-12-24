-- Importação de pedidos de outro sistema: código de origem e ajuste da numeração.
ALTER TABLE app.orders ADD COLUMN IF NOT EXISTS external_ref text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS orders_external_ref_uq ON app.orders (external_ref) WHERE external_ref IS NOT NULL;
--> statement-breakpoint
-- Pedidos importados mantêm o número de origem; a sequência avança para não repetir números.
CREATE OR REPLACE FUNCTION app.sync_order_number_seq() RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT setval('app.orders_number_seq', GREATEST((SELECT coalesce(max(number), 1) FROM app.orders), (SELECT last_value FROM app.orders_number_seq)));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.sync_order_number_seq() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.sync_order_number_seq() TO diskchopp_app;
