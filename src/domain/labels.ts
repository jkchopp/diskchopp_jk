/** Rótulos legíveis de status usados em toda a interface. */

export type OrderStatus = "draft" | "confirmed" | "dispatched" | "delivered" | "closed" | "cancelled";

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  draft: "Rascunho",
  confirmed: "Confirmado",
  dispatched: "Expedido",
  delivered: "Entregue",
  closed: "Encerrado",
  cancelled: "Cancelado",
};

export const ORDER_STATUS_TONE: Record<OrderStatus, Tone> = {
  draft: "neutral",
  confirmed: "info",
  dispatched: "warning",
  delivered: "success",
  closed: "success",
  cancelled: "danger",
};

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

export const MODALITY_LABEL = { sale: "Venda", consignment: "Consignação", bonus: "Bonificação" } as const;

export const CUSTOMER_KIND_LABEL = { fixed: "Ponto fixo", event: "Eventual" } as const;

export type EquipmentStatus = "available" | "reserved" | "at_event" | "fixed_at_customer" | "maintenance" | "written_off";

export const EQUIPMENT_STATUS_LABEL: Record<EquipmentStatus, string> = {
  available: "Disponível",
  reserved: "Reservado",
  at_event: "Em evento",
  fixed_at_customer: "Fixado em cliente",
  maintenance: "Em manutenção",
  written_off: "Baixado",
};

export const EQUIPMENT_STATUS_TONE: Record<EquipmentStatus, Tone> = {
  available: "success",
  reserved: "info",
  at_event: "warning",
  fixed_at_customer: "info",
  maintenance: "warning",
  written_off: "danger",
};

export type TaskKind =
  | "delivery"
  | "pickup"
  | "installation"
  | "uninstallation"
  | "maintenance"
  | "sanitization"
  | "visit"
  | "followup"
  | "equipment_pickup";

export const TASK_KIND_LABEL: Record<TaskKind, string> = {
  delivery: "Entrega",
  pickup: "Recolha",
  installation: "Instalação",
  uninstallation: "Desinstalação",
  maintenance: "Manutenção",
  sanitization: "Assepsia",
  visit: "Visita",
  followup: "Follow-up",
  equipment_pickup: "Retirada de equipamento",
};

export type TaskStatus = "planned" | "in_progress" | "done" | "failed" | "cancelled";

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  planned: "Planejada",
  in_progress: "Em andamento",
  done: "Realizada",
  failed: "Ocorrência",
  cancelled: "Cancelada",
};

export type ServiceStatus = "scheduled" | "in_progress" | "done" | "cancelled";
export const SERVICE_STATUS_LABEL: Record<ServiceStatus, string> = {
  scheduled: "Agendado",
  in_progress: "Em andamento",
  done: "Concluído",
  cancelled: "Cancelado",
};

export const ROUTE_STATUS_LABEL = { planned: "Planejada", released: "Liberada", executed: "Executada" } as const;

export const FUNNEL_STAGES = [
  { key: "new", label: "Novo contato" },
  { key: "quote", label: "Orçamento" },
  { key: "negotiation", label: "Negociação" },
  { key: "confirmed", label: "Confirmado" },
  { key: "done", label: "Realizado" },
  { key: "post_sale", label: "Pós-venda" },
  { key: "lost", label: "Perdido" },
] as const;

export const PARTNERSHIP_STAGES = [
  { key: "prospect", label: "Prospecção" },
  { key: "trial", label: "Teste" },
  { key: "active", label: "Parceria ativa" },
  { key: "at_risk", label: "Em risco" },
  { key: "inactive", label: "Inativo" },
] as const;

export const STOCK_MOVEMENT_LABEL: Record<string, string> = {
  entry: "Entrada",
  reserve: "Reserva",
  unreserve: "Liberação de reserva",
  dispatch_sale: "Saída — venda",
  dispatch_consignment: "Saída — consignação",
  dispatch_bonus: "Saída — bonificação",
  consignment_return_ok: "Devolução consignada apta",
  return_ok: "Devolução apta",
  loss: "Perda",
  damage: "Avaria",
  adjustment: "Ajuste manual",
  count_adjustment: "Ajuste de contagem",
};

export const COUNT_STATUS_LABEL = {
  open: "Aberta",
  review: "Em revisão",
  approved: "Aprovada",
  cancelled: "Cancelada",
} as const;

export const PAYMENT_STATUS_TONE: Record<string, Tone> = { nothing_due: "neutral", open: "danger", partial: "warning", paid: "success", overpaid: "info" };
