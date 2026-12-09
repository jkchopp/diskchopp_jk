/**
 * Resolve as conexões e chaves a partir das variáveis do projeto ou, como alternativa,
 * dos nomes criados pela integração oficial Supabase ↔ Vercel (POSTGRES_URL, ...).
 * Módulo sem dependências de servidor: usado pelo app e pelos scripts.
 */

/** Remove parâmetros que o node-postgres interpretaria por conta própria (sslmode etc.); o TLS é configurado no Pool. */
export function cleanPgUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    for (const k of ["sslmode", "sslrootcert", "supa", "pgbouncer"]) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return url;
  }
}

/** Conexão da aplicação (pooler em modo transação). */
export function appDatabaseUrl(): string | undefined {
  return cleanPgUrl(process.env.DATABASE_URL || process.env.POSTGRES_URL);
}

/** Pooler do Supabase em modo sessão (porta 5432), derivado da URL em modo transação (6543). */
function sessionPoolerFrom(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if (u.hostname.endsWith(".pooler.supabase.com") && u.port === "6543") u.port = "5432";
    return u.toString();
  } catch {
    return url;
  }
}

/**
 * Conexão do dono do schema, para migrations e seed. Prefere o pooler em modo sessão
 * (IPv4) ao host direto `db.<ref>.supabase.co`, que pode ser só IPv6.
 */
export function migrationDatabaseUrl(): string | undefined {
  return cleanPgUrl(
    process.env.MIGRATION_DATABASE_URL ||
      sessionPoolerFrom(process.env.POSTGRES_URL) ||
      process.env.POSTGRES_URL_NON_POOLING ||
      process.env.DATABASE_URL,
  );
}

/** Chave secreta do Supabase (somente servidor). */
export function supabaseSecretKey(): string | undefined {
  return process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
}

/** Chave pública do Supabase. */
export function supabasePublishableKey(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
}
