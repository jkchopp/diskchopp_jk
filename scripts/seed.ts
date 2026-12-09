/**
 * Recria o banco local com dados fictícios: pnpm db:reset
 * (apaga o schema app, aplica migrations e popula).
 */
import { config } from "dotenv";

const envIdx = process.argv.indexOf("--env");
config({ path: envIdx > 0 ? process.argv[envIdx + 1] : ".env.local" });

async function main() {
  // Na Vercel o build sempre roda com NODE_ENV=production; lá vale o VERCEL_ENV.
  const isProd = process.env.VERCEL ? process.env.VERCEL_ENV !== "preview" : process.env.NODE_ENV === "production";
  if (isProd) {
    throw new Error("Seed de demonstração bloqueado em produção.");
  }
  const url = (await import("../src/lib/db-env")).migrationDatabaseUrl()!;
  if (process.argv.includes("--if-empty")) {
    const { Pool } = await import("pg");
    const isLocal = /localhost|127\.0\.0\.1/.test(url);
    const pool = new Pool({ connectionString: url, max: 1, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
    const { rows } = await pool.query("select to_regclass('app.company_settings') is not null as has_table");
    const populated = rows[0].has_table ? (await pool.query("select count(*)::int as n from app.company_settings")).rows[0].n > 0 : false;
    await pool.end();
    if (populated) {
      console.log("Banco já populado; seed ignorado (--if-empty).");
      return;
    }
  }
  const { resetDatabase, seedBase, DEMO_USERS, DEMO_PASSWORD } = await import("../src/server/seed");
  const { seedDemoOrders } = await import("../src/server/seed-demo");
  await resetDatabase(url);
  const seed = await seedBase(url);
  if (!process.argv.includes("--no-orders")) await seedDemoOrders(seed);
  console.log("Banco populado com dados fictícios.");
  if (!process.env.VERCEL) {
    console.log(`Perfis de demonstração (senha "${DEMO_PASSWORD}"):`);
    for (const u of DEMO_USERS) console.log(`  ${u.role.padEnd(11)} ${u.email}`);
  }
  const { getPool } = await import("../src/server/db/client");
  await getPool().end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
