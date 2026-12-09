/**
 * Inicializa um banco NOVO de homologação/produção, sem dados fictícios:
 * configurações da empresa (a completar na tela Configurações), contas financeiras,
 * categorias, perfis padrão e o primeiro administrador.
 *
 * Uso (após pnpm db:migrate):
 *   BOOTSTRAP_ADMIN_EMAIL=... BOOTSTRAP_ADMIN_NAME="..." pnpm db:bootstrap [--env arquivo]
 *
 * - AUTH_PROVIDER=supabase: envia convite pelo Supabase Auth (o vínculo acontece no primeiro acesso).
 * - AUTH_PROVIDER=local: exige BOOTSTRAP_ADMIN_PASSWORD (mín. 12 caracteres).
 * Idempotente. Em banco já populado (ex.: preview com dados fictícios), só adiciona o administrador.
 */
import { config } from "dotenv";

const envIdx = process.argv.indexOf("--env");
config({ path: envIdx > 0 ? process.argv[envIdx + 1] : ".env.local" });

async function main() {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const name = process.env.BOOTSTRAP_ADMIN_NAME?.trim();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name) {
    throw new Error("Informe BOOTSTRAP_ADMIN_EMAIL e BOOTSTRAP_ADMIN_NAME.");
  }
  const provider = process.env.AUTH_PROVIDER ?? "local";
  if (provider === "local" && (process.env.BOOTSTRAP_ADMIN_PASSWORD ?? "").length < 12) {
    throw new Error("AUTH_PROVIDER=local exige BOOTSTRAP_ADMIN_PASSWORD com 12+ caracteres.");
  }
  const url = (await import("../src/lib/db-env")).migrationDatabaseUrl();
  if (!url) throw new Error("MIGRATION_DATABASE_URL não configurada");

  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { eq, sql } = await import("drizzle-orm");
  const { Pool } = await import("pg");
  const s = await import("../src/server/db/schema");
  const { DEFAULT_ROLES } = await import("../src/domain/permissions");
  const { DEFAULT_CREDIT_POLICY } = await import("../src/domain/payments");
  const { DEFAULT_CRM_PREFS, DEFAULT_ROUTE_PREFS } = await import("../src/server/services/common");

  const isLocal = /localhost|127\.0\.0\.1/.test(url);
  const pool = new Pool({ connectionString: url, max: 1, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
  const db = drizzle(pool, { schema: s });

  const [existingUser] = await db.select({ id: s.users.id }).from(s.users).where(sql`lower(${s.users.email}) = ${email}`);
  if (existingUser) {
    // Reenvio pontual do link de definir senha (BOOTSTRAP_RESEND_LINK=true; remova depois).
    if (provider === "supabase" && process.env.BOOTSTRAP_RESEND_LINK === "true") {
      const { createClient } = await import("@supabase/supabase-js");
      const { supabasePublishableKey } = await import("../src/lib/db-env");
      const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, supabasePublishableKey()!, {
        auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false },
      });
      const appUrl = process.env.APP_URL ?? "http://localhost:3000";
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: `${appUrl}/auth/callback?next=/definir-senha` });
      if (error) throw new Error(`Link não enviado pelo Supabase Auth: ${error.message}`);
      console.log("Novo link de definir senha enviado ao administrador.");
      await pool.end();
      return;
    }
    console.log("Administrador já cadastrado. Nada foi alterado.");
    await pool.end();
    return;
  }
  const initialized = (await db.select({ id: s.companySettings.id }).from(s.companySettings)).length > 0;

  const userId = await db.transaction(async (tx) => {
    if (!initialized) {
      await tx.insert(s.companySettings).values({
        id: 1,
        legalName: "A COMPLETAR",
        tradeName: process.env.BOOTSTRAP_TRADE_NAME ?? "JK CHOPP",
        minMarginBps: 2000,
        creditPolicy: DEFAULT_CREDIT_POLICY,
        routePrefs: DEFAULT_ROUTE_PREFS,
        crmPrefs: DEFAULT_CRM_PREFS,
      });
      await tx.insert(s.financialAccounts).values([
        { name: "Caixa", kind: "cash", isDefaultFor: ["cash"] },
        { name: "Banco principal", kind: "bank", isDefaultFor: ["pix", "transfer", "boleto"] },
        { name: "Operadora de cartões", kind: "acquirer", isDefaultFor: ["debit", "credit"] },
      ]);
      await tx.insert(s.financeCategories).values([
        { name: "Venda de chopp", kind: "income", systemKey: "sales" },
        { name: "Serviços técnicos", kind: "income", systemKey: "services" },
        { name: "Compra de chopp", kind: "expense", systemKey: "purchases" },
        { name: "Outras despesas", kind: "expense" },
      ]);
      for (const [key, r] of Object.entries(DEFAULT_ROLES)) {
        await tx.insert(s.roles).values({ key, name: r.name, privileged: r.privileged, permissions: r.permissions, system: true });
      }
    }
    const [adminRole] = await tx.select({ id: s.roles.id }).from(s.roles).where(eq(s.roles.key, "admin"));
    if (!adminRole) throw new Error("Perfil admin não encontrado.");
    const [user] = await tx
      .insert(s.users)
      .values({ name, email, roleId: adminRole.id, status: provider === "local" ? "active" : "invited", isDemo: false })
      .returning({ id: s.users.id });
    if (provider === "local") {
      const { hashPassword } = await import("../src/server/auth/password");
      await tx.insert(s.authCredentials).values({ userId: user.id, passwordHash: await hashPassword(process.env.BOOTSTRAP_ADMIN_PASSWORD!) });
    }
    await tx.insert(s.auditLog).values({ action: initialized ? "system.bootstrap_admin" : "system.bootstrap", entity: "users", entityId: user.id, data: { provider } });
    // Convite dentro da transação: se o Supabase recusar, nada fica gravado e dá para rodar de novo.
    if (provider === "supabase") {
      const { createClient } = await import("@supabase/supabase-js");
      const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, (await import("../src/lib/db-env")).supabaseSecretKey()!, { auth: { persistSession: false, autoRefreshToken: false } });
      const appUrl = process.env.APP_URL ?? "http://localhost:3000";
      const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: `${appUrl}/auth/callback?next=/definir-senha`, data: { name } });
      if (error) throw new Error(`Convite não enviado pelo Supabase Auth: ${error.message}`);
      console.log("Convite enviado ao administrador. MFA (TOTP) será exigido no primeiro acesso.");
    } else {
      console.log("Administrador local criado.");
    }
    return user.id;
  });

  console.log(`Banco inicializado. Usuário administrador: ${userId}. Complete os dados da empresa em Configurações.`);
  await pool.end();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
