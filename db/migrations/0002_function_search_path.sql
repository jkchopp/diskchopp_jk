-- Fixa o search_path de todas as funções do schema app (lint 0011 do Supabase).
DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'app' AND p.prokind = 'f'
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = app, pg_catalog, pg_temp', f.sig);
  END LOOP;
END $$;
