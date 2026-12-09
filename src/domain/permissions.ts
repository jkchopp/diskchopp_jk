/** Catálogo de permissões e matriz inicial de perfis. */

export const PERMISSIONS = {
  "dashboard.view": "Ver dashboard",
  "orders.view": "Ver todos os pedidos",
  "orders.view_assigned": "Ver pedidos/tarefas atribuídos a si",
  "orders.create": "Criar pedidos",
  "orders.edit": "Editar pedidos",
  "orders.cancel": "Cancelar/excluir pedidos",
  "orders.dispatch": "Registrar expedição e entrega",
  "orders.export": "Baixar PDF e exportar pedidos",
  "orders.view_costs": "Ver custos, margem e valor patrimonial",
  "pricing.manual": "Informar preço manual no item",
  "pricing.below_margin": "Negociar abaixo da margem mínima",
  "pricing.recalculate": "Recalcular pedido confirmado",
  "customers.view": "Ver clientes",
  "customers.edit": "Criar/editar clientes e CRM",
  "customers.prices": "Editar preços negociados",
  "customers.merge": "Mesclar clientes duplicados",
  "customers.registry_lookup": "Consultar CNPJ na base externa (CNPJá)",
  "customers.registry_paid": "Consultas de CNPJ com custo extra (dados fiscais e atualização online)",
  "products.view": "Ver produtos",
  "products.edit": "Criar/editar produtos e preços padrão",
  "services.view": "Ver serviços técnicos",
  "services.edit": "Cadastrar serviços e registrar execução",
  "equipment.view": "Ver equipamentos",
  "equipment.edit": "Cadastrar e movimentar equipamentos",
  "stock.view": "Ver estoque",
  "stock.move": "Registrar entradas, perdas e devoluções",
  "stock.count": "Abrir e registrar contagens",
  "stock.approve": "Aprovar ajustes e contagens",
  "consignment.manage": "Registrar consumo/devolução de consignados",
  "finance.view": "Ver finanças",
  "finance.payment_register": "Registrar pagamentos",
  "finance.payment_reverse": "Estornar pagamentos",
  "finance.edit": "Lançar despesas, transferências e contas",
  "finance.export": "Exportar dados financeiros",
  "agenda.view": "Ver agenda completa",
  "agenda.edit": "Criar/editar tarefas e rotas",
  "agenda.execute": "Registrar realização de tarefas atribuídas",
  "reports.view": "Ver relatórios",
  "reports.export": "Exportar relatórios",
  "settings.view": "Ver configurações",
  "settings.edit": "Editar configurações da empresa",
  "users.admin": "Administrar usuários e permissões",
  "audit.view": "Ver trilha de auditoria",
} as const;

export type Permission = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(p: string): p is Permission {
  return p in PERMISSIONS;
}

export const PERMISSION_GROUPS: { label: string; prefix: string }[] = [
  { label: "Dashboard", prefix: "dashboard." },
  { label: "Pedidos", prefix: "orders." },
  { label: "Preços", prefix: "pricing." },
  { label: "Clientes", prefix: "customers." },
  { label: "Produtos", prefix: "products." },
  { label: "Serviços técnicos", prefix: "services." },
  { label: "Equipamentos", prefix: "equipment." },
  { label: "Estoque", prefix: "stock." },
  { label: "Consignação", prefix: "consignment." },
  { label: "Finanças", prefix: "finance." },
  { label: "Agenda e rotas", prefix: "agenda." },
  { label: "Relatórios", prefix: "reports." },
  { label: "Configurações", prefix: "settings." },
  { label: "Usuários", prefix: "users." },
  { label: "Auditoria", prefix: "audit." },
];

export type RoleKey = "admin" | "commercial" | "finance" | "stock" | "logistics";

export const DEFAULT_ROLES: Record<RoleKey, { name: string; privileged: boolean; permissions: Permission[] }> = {
  admin: {
    name: "Administração",
    privileged: true,
    permissions: ALL_PERMISSIONS.filter((p) => p !== "orders.view_assigned"),
  },
  commercial: {
    name: "Comercial",
    privileged: false,
    permissions: [
      "dashboard.view",
      "orders.view",
      "orders.create",
      "orders.edit",
      "orders.cancel",
      "orders.export",
      "orders.view_costs",
      "pricing.manual",
      "customers.view",
      "customers.edit",
      "customers.prices",
      "customers.registry_lookup",
      "products.view",
      "services.view",
      "equipment.view",
      "stock.view",
      "consignment.manage",
      "agenda.view",
      "reports.view",
    ],
  },
  finance: {
    name: "Financeiro",
    privileged: true,
    permissions: [
      "dashboard.view",
      "orders.view",
      "orders.export",
      "orders.view_costs",
      "customers.view",
      "products.view",
      "consignment.manage",
      "finance.view",
      "finance.payment_register",
      "finance.payment_reverse",
      "finance.edit",
      "finance.export",
      "reports.view",
      "reports.export",
      "settings.view",
    ],
  },
  stock: {
    name: "Estoque",
    privileged: false,
    permissions: [
      "dashboard.view",
      "orders.view",
      "orders.dispatch",
      "products.view",
      "equipment.view",
      "equipment.edit",
      "stock.view",
      "stock.move",
      "stock.count",
      "stock.approve",
      "consignment.manage",
      "agenda.view",
      "reports.view",
    ],
  },
  logistics: {
    name: "Logística e técnico",
    privileged: false,
    permissions: [
      "orders.view_assigned",
      "orders.dispatch",
      "equipment.view",
      "agenda.execute",
      "services.view",
    ],
  },
};

export function hasPermission(perms: readonly string[], p: Permission): boolean {
  return perms.includes(p);
}
