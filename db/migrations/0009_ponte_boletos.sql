-- Ponte: boletos gerados em outro sistema (ex.: JK GESTÃO) para pedidos do DISK CHOPP.
-- Só leitura no DISK CHOPP: o boleto é emitido e controlado lá; aqui aparece no pedido.
CREATE TABLE IF NOT EXISTS app.ponte_boleto (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  origem text NOT NULL,
  ref text NOT NULL UNIQUE,
  order_id uuid NOT NULL REFERENCES app.orders(id),
  parcela integer,
  numero_documento text,
  nosso_numero text,
  banco text,
  linha_digitavel text,
  codigo_barras text,
  emissao date,
  vencimento date,
  valor_cents bigint NOT NULL DEFAULT 0,
  situacao text NOT NULL,
  atualizado_origem timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ponte_boleto_order_idx ON app.ponte_boleto (order_id);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.ponte_boleto TO diskchopp_app;
--> statement-breakpoint
SELECT app._apply_policies('ponte_boleto',
  '((select app.is_system()) OR (select app.has_any_perm(array[''finance.view'',''orders.view'',''ponte.sync''])))',
  '((select app.is_system()) OR (select app.has_perm(''ponte.sync'')))');
