/** Perfis de demonstração (dados fictícios; só funcionam com AUTH_PROVIDER=local e DEMO_MODE=true fora de produção). */
import type { RoleKey } from "@/domain/permissions";

export const DEMO_PASSWORD = "demo12345";

export const DEMO_USERS: { key: string; name: string; email: string; role: RoleKey; sector: string; jobTitle: string }[] = [
  { key: "admin", name: "Ana Administração", email: "admin@jkchopp.local", role: "admin", sector: "Diretoria", jobTitle: "Administradora" },
  { key: "commercial", name: "Carlos Comercial", email: "comercial@jkchopp.local", role: "commercial", sector: "Comercial", jobTitle: "Vendedor" },
  { key: "finance", name: "Fernanda Financeiro", email: "financeiro@jkchopp.local", role: "finance", sector: "Financeiro", jobTitle: "Analista financeira" },
  { key: "stock", name: "Eduardo Estoque", email: "estoque@jkchopp.local", role: "stock", sector: "Operações", jobTitle: "Estoquista" },
  { key: "logistics", name: "Lucas Logística", email: "logistica@jkchopp.local", role: "logistics", sector: "Operações", jobTitle: "Entregador/técnico" },
  { key: "logistics2", name: "Paula Entregas", email: "entregas@jkchopp.local", role: "logistics", sector: "Operações", jobTitle: "Entregadora" },
];

