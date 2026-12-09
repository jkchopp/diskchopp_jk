/**
 * Aplica as migrations versionadas em db/migrations.
 * Usa MIGRATION_DATABASE_URL (dono do schema). Uso: pnpm db:migrate [--env .env.test]
 */
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

const envIdx = process.argv.indexOf("--env");
config({ path: envIdx > 0 ? process.argv[envIdx + 1] : ".env.local" });

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL não configurada");
  const isLocal = /localhost|127\.0\.0\.1/.test(url);
  const pool = new Pool({ connectionString: url, max: 1, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
  await migrate(drizzle(pool), { migrationsFolder: "db/migrations", migrationsSchema: "drizzle" });
  const { rows } = await pool.query(
    "select count(*)::int as n from pg_tables where schemaname='app' and not rowsecurity",
  );
  if (rows[0].n > 0) throw new Error(`${rows[0].n} tabela(s) do schema app sem RLS habilitado`);
  console.log("Migrations aplicadas. RLS habilitado em todas as tabelas do schema app.");
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
