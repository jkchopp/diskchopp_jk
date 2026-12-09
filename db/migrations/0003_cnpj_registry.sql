-- Consulta de CNPJ (CNPJá) e documentos alfanuméricos.
-- 1) Documentos como texto normalizado: maiúsculas, sem . / - e espaços; zeros à esquerda preservados.
UPDATE app.customers SET document = upper(regexp_replace(document, '[./\s-]', '', 'g'))
WHERE document <> upper(regexp_replace(document, '[./\s-]', '', 'g'));
--> statement-breakpoint
UPDATE app.company_settings SET document = upper(regexp_replace(document, '[./\s-]', '', 'g'))
WHERE document <> upper(regexp_replace(document, '[./\s-]', '', 'g'));
--> statement-breakpoint
-- 2) Endereço cadastral (Receita/CNPJá) separado do endereço operacional/entrega
--    e metadados da última consulta (situação, matriz/filial, datas, origem).
ALTER TABLE app.customers ADD COLUMN IF NOT EXISTS registered_address jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
ALTER TABLE app.customers ADD COLUMN IF NOT EXISTS registry jsonb;
--> statement-breakpoint
ALTER TABLE app.company_settings ADD COLUMN IF NOT EXISTS registry jsonb;
--> statement-breakpoint
-- 3) Retrato do cliente no pedido confirmado: PDFs e históricos não mudam
--    quando o cadastro é atualizado depois.
ALTER TABLE app.orders ADD COLUMN IF NOT EXISTS customer_snapshot jsonb;
--> statement-breakpoint
UPDATE app.orders o SET customer_snapshot = jsonb_build_object(
  'name', c.name, 'legalName', c.legal_name, 'document', c.document, 'phone', c.phone,
  'email', c.email, 'address', c.address, 'capturedAt', now(), 'backfilled', true)
FROM app.customers c
WHERE c.id = o.customer_id AND o.status <> 'draft' AND o.customer_snapshot IS NULL;
--> statement-breakpoint
-- 4) Registro das consultas: auditoria, limite de uso e reaproveitamento sem novo débito.
--    Guarda apenas o resultado já mapeado (nunca a resposta bruta nem a chave).
CREATE TABLE IF NOT EXISTS app.cnpj_lookups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES app.users(id),
  tax_id text NOT NULL,
  mode text NOT NULL,
  purpose text NOT NULL DEFAULT 'basic',
  outcome text NOT NULL,
  result jsonb,
  data_updated_at timestamptz,
  stale boolean NOT NULL DEFAULT false,
  cost integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cnpj_lookups_purpose_ck CHECK (purpose IN ('basic','fiscal','online')),
  CONSTRAINT cnpj_lookups_outcome_ck CHECK (outcome IN ('found','not_found','error','reused'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cnpj_lookups_tax_idx ON app.cnpj_lookups (tax_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cnpj_lookups_user_idx ON app.cnpj_lookups (user_id, created_at DESC);
--> statement-breakpoint
GRANT SELECT, INSERT ON app.cnpj_lookups TO diskchopp_app;
--> statement-breakpoint
SELECT app._apply_policies('cnpj_lookups',
  '(select app.is_system()) OR (select app.has_any_perm(array[''customers.registry_lookup'',''settings.edit'']))',
  '(select app.is_system()) OR ((select app.has_any_perm(array[''customers.registry_lookup'',''settings.edit''])) AND user_id = app.current_user_id())');
--> statement-breakpoint
-- 5) Permissões novas nos perfis de sistema (perfis personalizados ficam a cargo do administrador).
UPDATE app.roles SET permissions = array(SELECT DISTINCT unnest(permissions || array['customers.registry_lookup','customers.registry_paid']::text[]))
WHERE key = 'admin' AND system;
--> statement-breakpoint
UPDATE app.roles SET permissions = array(SELECT DISTINCT unnest(permissions || array['customers.registry_lookup']::text[]))
WHERE key = 'commercial' AND system;
