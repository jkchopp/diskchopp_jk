-- Exclusão de pedidos: lógica (os livros de estoque e financeiro são imutáveis).
ALTER TABLE app.orders ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
--> statement-breakpoint
ALTER TABLE app.orders ADD COLUMN IF NOT EXISTS deleted_by uuid;
--> statement-breakpoint
ALTER TABLE app.orders ADD COLUMN IF NOT EXISTS delete_reason text;
