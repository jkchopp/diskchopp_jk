import type { Permission } from "@/domain/permissions";

export type NavSection = "Menu" | "Operação" | "Gestão" | "Sistema";

export const NAV: { href: string; label: string; perms: Permission[]; icon: string; section: NavSection }[] = [
  { href: "/dashboard", label: "Dashboard", perms: ["dashboard.view"], icon: "M3 13h8V3H3zm0 8h8v-6H3zm10 0h8V11h-8zm0-18v6h8V3z" , section: "Menu" },
  { href: "/pedidos", label: "Pedidos", perms: ["orders.view", "orders.view_assigned"], icon: "M6 2h9l5 5v15H6zM14 3v5h5M9 13h8M9 17h8" , section: "Menu" },
  { href: "/clientes", label: "Clientes", perms: ["customers.view"], icon: "M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0M4 21a8 8 0 0 1 16 0" , section: "Menu" },
  { href: "/agenda", label: "Agenda e Rotas", perms: ["agenda.view", "agenda.execute"], icon: "M4 5h16v16H4zM4 9h16M8 3v4M16 3v4" , section: "Menu" },
  { href: "/produtos", label: "Produtos", perms: ["products.view"], icon: "M7 3h10v4H7zM6 7h12v14H6zM9 11h6" , section: "Operação" },
  { href: "/servicos", label: "Serviços Técnicos", perms: ["services.view"], icon: "M14 6l4 4-9 9H5v-4zM16 4l4 4" , section: "Operação" },
  { href: "/equipamentos", label: "Equipamentos", perms: ["equipment.view"], icon: "M5 4h10v16H5zM15 8h3a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-3" , section: "Operação" },
  { href: "/estoque", label: "Estoque", perms: ["stock.view"], icon: "M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10" , section: "Operação" },
  { href: "/financas", label: "Finanças", perms: ["finance.view"], icon: "M3 6h18v12H3zM3 10h18M7 15h4" , section: "Gestão" },
  { href: "/relatorios", label: "Relatórios", perms: ["reports.view"], icon: "M4 20V10M10 20V4M16 20v-7M22 20H2" , section: "Gestão" },
  { href: "/configuracoes", label: "Configurações", perms: ["settings.view", "users.admin"], icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19 12l2-1-1-3-2 .5-1.5-1.5.5-2-3-1-1 2h-2l-1-2-3 1 .5 2L6 7.5 4 7l-1 3 2 1v2l-2 1 1 3 2-.5 1.5 1.5-.5 2 3 1 1-2h2l1 2 3-1-.5-2 1.5-1.5 2 .5 1-3-2-1z" , section: "Sistema" },
];
