/**
 * Recria o banco local com dados fictícios: pnpm db:reset
 * (apaga o schema app, aplica migrations e popula).
 */
import { config } from "dotenv";

const envIdx = process.argv.indexOf("--env");
config({ path: envIdx > 0 ? process.argv[envIdx + 1] : ".env.local" });

async function main() {
  if (process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production") {
    throw new Error("Seed de demonstração bloqueado em produção.");
  }
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL!;
  const { resetDatabase, seedBase, DEMO_USERS, DEMO_PASSWORD } = await import("../src/server/seed");
  const { seedDemoOrders } = await import("../src/server/seed-demo");
  await resetDatabase(url);
  const seed = await seedBase(url);
  if (!process.argv.includes("--no-orders")) await seedDemoOrders(seed);
  console.log("Banco populado com dados fictícios.");
  console.log(`Perfis de demonstração (senha "${DEMO_PASSWORD}"):`);
  for (const u of DEMO_USERS) console.log(`  ${u.role.padEnd(11)} ${u.email}`);
  const { getPool } = await import("../src/server/db/client");
  await getPool().end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
