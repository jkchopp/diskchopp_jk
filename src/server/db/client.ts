import "server-only";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { appDatabaseUrl } from "@/lib/db-env";
import * as schema from "./schema";

export type DB = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

const globalForDb = globalThis as unknown as { __diskchoppPool?: Pool };

function createPool(): Pool {
  const connectionString = appDatabaseUrl();
  if (!connectionString) throw new Error("DATABASE_URL não configurada");
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  return new Pool({
    connectionString,
    max: Number(process.env.DB_POOL_MAX ?? (isLocal ? 10 : 5)),
    ssl: isLocal || process.env.DB_SSL === "disable" ? undefined : { rejectUnauthorized: false },
    idleTimeoutMillis: 10000,
  });
}

export function getPool(): Pool {
  if (!globalForDb.__diskchoppPool) globalForDb.__diskchoppPool = createPool();
  return globalForDb.__diskchoppPool;
}

let dbInstance: DB | null = null;
export function getDb(): DB {
  if (!dbInstance) dbInstance = drizzle(getPool(), { schema });
  return dbInstance;
}

function appRole(): string {
  const role = process.env.DB_APP_ROLE ?? "diskchopp_app";
  if (!/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error("DB_APP_ROLE inválido");
  return role;
}

const RETRYABLE = new Set(["40001", "40P01"]);

async function runTx<T>(ctx: "user" | "system", userId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await getDb().transaction(async (tx) => {
        await tx.execute(sql.raw(`SET LOCAL ROLE ${appRole()}`));
        await tx.execute(
          sql`select set_config('app.ctx', ${ctx}, true), set_config('app.user_id', ${userId ?? ""}, true), set_config('statement_timeout', '20000', true)`,
        );
        return fn(tx);
      });
    } catch (err) {
      const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
      if (code && RETRYABLE.has(code) && attempt < 3) {
        attempt++;
        await new Promise((r) => setTimeout(r, 20 * attempt + Math.random() * 30));
        continue;
      }
      throw err;
    }
  }
}

/** Executa no contexto do usuário: papel sem privilégios + RLS por permissão. */
export function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return runTx("user", userId, fn);
}

/** Rotinas servidoras privilegiadas (login, sessão, convites). Uso restrito. */
export function withSystem<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return runTx("system", null, fn);
}

export { schema };
