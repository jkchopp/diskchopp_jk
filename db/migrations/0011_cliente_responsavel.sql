-- Cliente pessoa jurídica: dados e endereço do responsável pela empresa.
-- Formato: { name, document (CPF), phone, email, address: { street, number, complement, district, city, state, zip } }
ALTER TABLE app.customers ADD COLUMN IF NOT EXISTS responsible jsonb NOT NULL DEFAULT '{}'::jsonb;
