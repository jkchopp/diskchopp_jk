#!/usr/bin/env bash
# Cria o usuário e os bancos locais do DISK CHOPP (desenvolvimento e testes).
# Requer PostgreSQL 14+ local e acesso como superusuário "postgres".
set -euo pipefail
PSQL_SUPER=${PSQL_SUPER:-"sudo -u postgres psql"}
$PSQL_SUPER -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'diskchopp') THEN
    CREATE ROLE diskchopp LOGIN PASSWORD 'diskchopp' CREATEDB CREATEROLE;
  ELSE
    ALTER ROLE diskchopp CREATEDB CREATEROLE;
  END IF;
END $$;
SQL
for db in diskchopp diskchopp_test; do
  $PSQL_SUPER -tc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 || $PSQL_SUPER -c "CREATE DATABASE $db OWNER diskchopp"
done
echo "Bancos locais prontos: diskchopp e diskchopp_test"
