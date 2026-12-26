-- Vendedores (indicação de clientes) e comissão por litro.
-- Vendedor não precisa ser usuário do sistema: é só um cadastro para indicar quem trouxe o cliente.
CREATE TABLE IF NOT EXISTS app.sellers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sellers_name_uq ON app.sellers (lower(name));
--> statement-breakpoint
ALTER TABLE app.customers ADD COLUMN IF NOT EXISTS seller_id uuid REFERENCES app.sellers(id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS customers_seller_idx ON app.customers (seller_id) WHERE seller_id IS NOT NULL;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.sellers TO diskchopp_app;
--> statement-breakpoint
SELECT app._apply_policies('sellers',
  '(select app.has_any_perm(array[''customers.view'',''orders.view'',''orders.view_assigned'',''orders.export'',''reports.view'']))',
  '(select app.has_perm(''customers.edit''))');
