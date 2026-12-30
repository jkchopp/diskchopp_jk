-- Ponte financeira desligada (pedido do responsável em 30/12/2026).
-- Os gatilhos continuam existindo, mas não anotam mais nada na fila de saída
-- enquanto app.ponte_chave.ligada for falso. Para religar: UPDATE app.ponte_chave SET ligada = true
-- e PONTE_LIGADA=true nas variáveis do servidor.
CREATE TABLE IF NOT EXISTS app.ponte_chave (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ligada boolean NOT NULL DEFAULT false,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE app.ponte_chave ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO app.ponte_chave (id, ligada) VALUES (1, false) ON CONFLICT (id) DO UPDATE SET ligada = false, atualizado_em = now();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.ponte_anotar(p_tipo text, p_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS $$
  INSERT INTO app.ponte_saida (tipo, entidade_id)
  SELECT p_tipo, p_id WHERE p_id IS NOT NULL AND EXISTS (SELECT 1 FROM app.ponte_chave WHERE ligada);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ponte_anotar(text, uuid) FROM PUBLIC;
