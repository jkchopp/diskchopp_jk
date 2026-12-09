/**
 * Dados fictícios reproduzíveis para desenvolvimento, testes e preview.
 * Nunca use em produção (bloqueado por VERCEL_ENV=production).
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { DEFAULT_ROLES, type RoleKey } from "@/domain/permissions";
import { DEFAULT_CREDIT_POLICY } from "@/domain/payments";
import { hashPassword } from "./auth/password";
import * as s from "./db/schema";
import { DEFAULT_CRM_PREFS, DEFAULT_ROUTE_PREFS } from "./services/common";

export const DEMO_PASSWORD = "demo12345";

export const DEMO_USERS: { key: string; name: string; email: string; role: RoleKey; sector: string; jobTitle: string }[] = [
  { key: "admin", name: "Ana Administração", email: "admin@jkchopp.local", role: "admin", sector: "Diretoria", jobTitle: "Administradora" },
  { key: "commercial", name: "Carlos Comercial", email: "comercial@jkchopp.local", role: "commercial", sector: "Comercial", jobTitle: "Vendedor" },
  { key: "finance", name: "Fernanda Financeiro", email: "financeiro@jkchopp.local", role: "finance", sector: "Financeiro", jobTitle: "Analista financeira" },
  { key: "stock", name: "Eduardo Estoque", email: "estoque@jkchopp.local", role: "stock", sector: "Operações", jobTitle: "Estoquista" },
  { key: "logistics", name: "Lucas Logística", email: "logistica@jkchopp.local", role: "logistics", sector: "Operações", jobTitle: "Entregador/técnico" },
  { key: "logistics2", name: "Paula Entregas", email: "entregas@jkchopp.local", role: "logistics", sector: "Operações", jobTitle: "Entregadora" },
];

function ownerPool(url: string) {
  const isLocal = /localhost|127\.0\.0\.1/.test(url);
  return new Pool({ connectionString: url, max: 2, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
}

export async function resetDatabase(url: string) {
  const pool = ownerPool(url);
  await pool.query("drop schema if exists app cascade; drop schema if exists drizzle cascade;");
  await migrate(drizzle(pool), { migrationsFolder: "db/migrations", migrationsSchema: "drizzle" });
  await pool.end();
}

export interface SeedResult {
  users: Record<string, string>;
  variants: Record<string, string>;
  products: Record<string, string>;
  customers: Record<string, string>;
  services: Record<string, string>;
  equipment: Record<string, string>;
  accounts: Record<string, string>;
}

/** Dados base: configurações, perfis, usuários de demonstração, catálogo, clientes e estoque. */
export async function seedBase(url: string, opts: { demoUsers?: boolean } = { demoUsers: true }): Promise<SeedResult> {
  if (process.env.VERCEL_ENV === "production") throw new Error("Seed de demonstração bloqueado em produção.");
  const pool = ownerPool(url);
  const db = drizzle(pool, { schema: s });
  const out: SeedResult = { users: {}, variants: {}, products: {}, customers: {}, services: {}, equipment: {}, accounts: {} };

  await db.insert(s.companySettings).values({
    id: 1,
    legalName: "JK CHOPP COMÉRCIO DE BEBIDAS LTDA",
    tradeName: "JK CHOPP",
    document: "00.000.000/0001-00",
    address: "Rua Fictícia do Malte, 100 — Vila Lúpulo",
    city: "São Paulo",
    state: "SP",
    zip: "01000-000",
    phone: "(11) 90000-0000",
    email: "contato@jkchopp.example",
    pixKey: "pix@jkchopp.example",
    pixKeyType: "email",
    minMarginBps: 2000,
    creditPolicy: DEFAULT_CREDIT_POLICY,
    routePrefs: DEFAULT_ROUTE_PREFS,
    crmPrefs: DEFAULT_CRM_PREFS,
  });

  const accs = await db
    .insert(s.financialAccounts)
    .values([
      { name: "Caixa da loja", kind: "cash", isDefaultFor: ["cash"] },
      { name: "Banco Fictício S.A.", kind: "bank", isDefaultFor: ["pix", "transfer", "boleto"] },
      { name: "Operadora de cartões", kind: "acquirer", isDefaultFor: ["debit", "credit"] },
    ])
    .returning();
  out.accounts = { cash: accs[0].id, bank: accs[1].id, acquirer: accs[2].id };

  await db.insert(s.financeCategories).values([
    { name: "Venda de chopp", kind: "income", systemKey: "sales" },
    { name: "Serviços técnicos", kind: "income", systemKey: "services" },
    { name: "Compra de chopp", kind: "expense", systemKey: "purchases" },
    { name: "Combustível", kind: "expense" },
    { name: "Manutenção de equipamentos", kind: "expense" },
    { name: "Salários", kind: "expense" },
    { name: "Aluguel", kind: "expense" },
    { name: "Outras despesas", kind: "expense" },
  ]);

  const roleIds: Record<string, string> = {};
  for (const [key, r] of Object.entries(DEFAULT_ROLES)) {
    const [row] = await db.insert(s.roles).values({ key, name: r.name, privileged: r.privileged, permissions: r.permissions, system: true }).returning();
    roleIds[key] = row.id;
  }

  if (opts.demoUsers !== false) {
    const hash = await hashPassword(DEMO_PASSWORD);
    for (const u of DEMO_USERS) {
      const [row] = await db
        .insert(s.users)
        .values({ name: u.name, email: u.email, sector: u.sector, jobTitle: u.jobTitle, roleId: roleIds[u.role], status: "active", isDemo: true })
        .returning();
      await db.insert(s.authCredentials).values({ userId: row.id, passwordHash: hash });
      out.users[u.key] = row.id;
    }
  }

  const catalog = [
    { key: "pilsen", beerType: "Pilsen", brand: "JK Premium", name: "Pilsen Clássica", liters: [20, 30, 50], cost: 70000, fixed: 120000, event: 140000 },
    { key: "ipa", beerType: "IPA", brand: "Serra Alta", name: "IPA Lupulada", liters: [30, 50], cost: 95000, fixed: 160000, event: 180000 },
    { key: "vinho", beerType: "Vinho", brand: "Vale Roxo", name: "Chopp de Vinho", liters: [20, 30], cost: 80000, fixed: 135000, event: 150000 },
    { key: "weiss", beerType: "Weiss", brand: "Serra Alta", name: "Weiss de Trigo", liters: [30], cost: 85000, fixed: 145000, event: null as number | null },
  ];
  for (const p of catalog) {
    const [prod] = await db.insert(s.products).values({ beerType: p.beerType, brand: p.brand, name: p.name }).returning();
    out.products[p.key] = prod.id;
    for (const l of p.liters) {
      const [v] = await db.insert(s.productVariants).values({ productId: prod.id, liters: l, costPerLiterE4: p.cost, priceFixedE4: p.fixed, priceEventE4: p.event }).returning();
      out.variants[`${p.key}${l}`] = v.id;
      await db.insert(s.variantPriceHistory).values({ variantId: v.id, version: 1, costPerLiterE4: p.cost, priceFixedE4: p.fixed, priceEventE4: p.event, reason: "Cadastro inicial" });
      const qty = p.key === "weiss" ? 0 : 20;
      if (qty) await db.insert(s.stockMovements).values({ variantId: v.id, kind: "entry", physicalDelta: qty, reason: "Saldo inicial (seed)", occurredAt: new Date(Date.now() - 7 * 86400000) });
    }
  }

  const svcs = await db
    .insert(s.technicalServices)
    .values([
      { name: "Instalação de chopeira", category: "installation", priceCents: 8000, checklist: ["Testar pressão", "Conferir vazamentos", "Orientar cliente"] },
      { name: "Desinstalação", category: "uninstallation", priceCents: 5000 },
      { name: "Assepsia de chopeira", category: "sanitization", priceCents: 6000, checklist: ["Detergente alcalino", "Enxágue", "Sanitizante"] },
      { name: "Manutenção corretiva", category: "maintenance", priceCents: 12000 },
      { name: "Entrega agendada", category: "delivery", priceCents: 4000 },
    ])
    .returning();
  out.services = { install: svcs[0].id, uninstall: svcs[1].id, sanitize: svcs[2].id, maintenance: svcs[3].id, delivery: svcs[4].id };

  const eqs = await db
    .insert(s.equipment)
    .values([
      { name: "Chopeira elétrica 1 via", category: "Chopeira", code: "CH-01", assetTag: "PAT-0001", internalValueCents: 250000, taps: 1, weightKg: "18.50", serialNumber: "SN-A1" },
      { name: "Chopeira elétrica 2 vias", category: "Chopeira", code: "CH-02", assetTag: "PAT-0002", internalValueCents: 420000, taps: 2, weightKg: "26.00", serialNumber: "SN-A2" },
      { name: "Chopeira gelo 1 via", category: "Chopeira", code: "CH-03", assetTag: "PAT-0003", internalValueCents: 150000, taps: 1, weightKg: "12.00" },
      { name: "Chopeira elétrica 2 vias", category: "Chopeira", code: "CH-04", assetTag: "PAT-0004", internalValueCents: 420000, taps: 2, weightKg: "26.00" },
      { name: "Cilindro de CO₂ 6 kg", category: "Acessório", code: "CO-01", assetTag: "PAT-0101", internalValueCents: 60000, taps: 0, weightKg: "11.00" },
      { name: "Cilindro de CO₂ 6 kg", category: "Acessório", code: "CO-02", assetTag: "PAT-0102", internalValueCents: 60000, taps: 0, weightKg: "11.00" },
    ])
    .returning();
  eqs.forEach((e) => (out.equipment[e.code] = e.id));
  for (const e of eqs) await db.insert(s.equipmentMovements).values({ equipmentId: e.id, kind: "register", toStatus: "available", location: "Depósito" });

  const cust = await db
    .insert(s.customers)
    .values([
      {
        kind: "fixed",
        name: "Bar do Zé (fictício)",
        legalName: "Bar do Zé Ltda",
        document: "11111111000111",
        phone: "11911110001",
        email: "bardoze@example.com",
        address: { street: "Rua das Torneiras", number: "10", district: "Centro", city: "São Paulo", state: "SP", zip: "01001-000", lat: -23.5489, lng: -46.6388 },
        contacts: [{ name: "Zé", role: "Proprietário", phone: "11911110001" }],
        serviceHours: "Ter a Dom, 16h–01h",
        routeDays: [5],
        paymentTerms: "PIX na entrega",
        partnershipStage: "active",
        salesOwnerId: out.users.commercial ?? null,
      },
      {
        kind: "fixed",
        name: "Restaurante Sabor da Serra (fictício)",
        legalName: "Sabor da Serra ME",
        document: "22222222000122",
        phone: "11922220002",
        address: { street: "Av. do Lúpulo", number: "250", district: "Pinheiros", city: "São Paulo", state: "SP", zip: "05422-000", lat: -23.5614, lng: -46.6825 },
        routeDays: [2, 5],
        paymentTerms: "Boleto 15 dias",
        partnershipStage: "active",
        salesOwnerId: out.users.commercial ?? null,
      },
      {
        kind: "event",
        name: "Maria Eventos (fictício)",
        document: "33333333333",
        phone: "11933330003",
        address: { street: "Rua da Festa", number: "77", district: "Mooca", city: "São Paulo", state: "SP", zip: "03100-000", lat: -23.5505, lng: -46.5996 },
        funnelStage: "confirmed",
        leadSource: "Instagram",
        salesOwnerId: out.users.commercial ?? null,
      },
      {
        kind: "event",
        name: "João Casamentos (fictício)",
        document: "44444444444",
        phone: "11944440004",
        address: { street: "Estrada do Sítio", number: "s/n", district: "Zona Rural", city: "Cotia", state: "SP" },
        funnelStage: "quote",
        leadSource: "Indicação",
        nextContactDate: new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10),
        nextAction: "Retornar orçamento",
      },
    ])
    .returning();
  out.customers = { bar: cust[0].id, restaurant: cust[1].id, maria: cust[2].id, joao: cust[3].id };

  // Preço negociado (Bar do Zé): R$ 11,00/L para 30 e 50 L; exceção de R$ 10,00/L só para 30 L.
  await db.insert(s.customerPrices).values([
    { customerId: out.customers.bar, productId: out.products.pilsen, kind: "product", liters: 30, priceE4: 110000, reason: "Parceria (seed)" },
    { customerId: out.customers.bar, productId: out.products.pilsen, kind: "product", liters: 50, priceE4: 110000, reason: "Parceria (seed)" },
    { customerId: out.customers.bar, productId: out.products.pilsen, variantId: out.variants.pilsen30, kind: "variant", liters: 30, priceE4: 100000, reason: "Exceção 30 L (seed)" },
  ]);

  await pool.end();
  return out;
}
