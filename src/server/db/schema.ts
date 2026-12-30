/**
 * Esquema do banco do DISK CHOPP (PostgreSQL).
 *
 * Todas as tabelas ficam no schema `app`, que não é exposto pela API REST do
 * Supabase. RLS é habilitado e forçado em todas elas (ver migration de segurança).
 * Valores monetários: inteiros em centavos (*_cents). Preço por litro: inteiro E4.
 */
import { sql } from "drizzle-orm";
import type { CustomerSnapshot, RegistryInfo } from "@/domain/registry";
import {
  bigint,
  bigserial,
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const app = pgSchema("app");

const tstzrange = customType<{ data: string; driverData: string }>({
  dataType() {
    return "tstzrange";
  },
});

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

export type Address = {
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  city?: string;
  state?: string;
  zip?: string;
  lat?: number | null;
  lng?: number | null;
};

// ───────────────────────── Configurações ─────────────────────────

export const companySettings = app.table("company_settings", {
  id: integer("id").primaryKey().default(1),
  legalName: text("legal_name").notNull().default("JK CHOPP LTDA"),
  tradeName: text("trade_name").notNull().default("JK CHOPP"),
  document: text("document").notNull().default(""),
  address: text("address").notNull().default(""),
  city: text("city").notNull().default(""),
  state: text("state").notNull().default(""),
  zip: text("zip").notNull().default(""),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  website: text("website").notNull().default(""),
  logoData: text("logo_data"),
  pixKey: text("pix_key").notNull().default(""),
  pixKeyType: text("pix_key_type").notNull().default("cnpj"),
  minMarginBps: integer("min_margin_bps").notNull().default(2000),
  creditPolicy: jsonb("credit_policy").notNull(),
  boletoDefaultDays: integer("boleto_default_days").notNull().default(15),
  routePrefs: jsonb("route_prefs").notNull(),
  crmPrefs: jsonb("crm_prefs").notNull(),
  containersEnabled: boolean("containers_enabled").notNull().default(true),
  allowNegativeStock: boolean("allow_negative_stock").notNull().default(true),
  registry: jsonb("registry").$type<RegistryInfo>(),
  updatedAt: updatedAt(),
  updatedBy: uuid("updated_by"),
});

export const financialAccounts = app.table("financial_accounts", {
  id: id(),
  name: text("name").notNull(),
  kind: text("kind").notNull(), // cash | bank | wallet | acquirer
  active: boolean("active").notNull().default(true),
  openingBalanceCents: integer("opening_balance_cents").notNull().default(0),
  isDefaultFor: text("is_default_for").array().notNull().default(sql`'{}'::text[]`),
  createdAt: createdAt(),
});

export const financeCategories = app.table("finance_categories", {
  id: id(),
  name: text("name").notNull(),
  kind: text("kind").notNull(), // income | expense
  systemKey: text("system_key").unique(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

// ───────────────────────── Usuários e segurança ─────────────────────────

export const roles = app.table("roles", {
  id: id(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  privileged: boolean("privileged").notNull().default(false),
  system: boolean("system").notNull().default(false),
  permissions: text("permissions").array().notNull().default(sql`'{}'::text[]`),
  updatedAt: updatedAt(),
});

export const users = app.table(
  "users",
  {
    id: id(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    sector: text("sector").notNull().default(""),
    jobTitle: text("job_title").notNull().default(""),
    roleId: uuid("role_id").notNull().references(() => roles.id),
    status: text("status").notNull().default("invited"), // invited | active | inactive
    theme: text("theme").notNull().default("system"),
    authUserId: uuid("auth_user_id").unique(),
    isDemo: boolean("is_demo").notNull().default(false),
    lastLoginAt: ts("last_login_at"),
    deactivatedAt: ts("deactivated_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_lower_uq").on(sql`lower(${t.email})`)],
);

export const authCredentials = app.table("auth_credentials", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  passwordHash: text("password_hash").notNull(),
  updatedAt: updatedAt(),
});

export const sessions = app.table(
  "sessions",
  {
    id: id(),
    tokenHash: text("token_hash").notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    expiresAt: ts("expires_at").notNull(),
    revokedAt: ts("revoked_at"),
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const invitations = app.table("invitations", {
  id: id(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  tokenHash: text("token_hash").notNull().unique(),
  purpose: text("purpose").notNull().default("invite"), // invite | reset
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

export const loginAttempts = app.table(
  "login_attempts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    key: text("key").notNull(),
    success: boolean("success").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("login_attempts_key_idx").on(t.key, t.createdAt)],
);

export const auditLog = app.table(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: uuid("user_id"),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    reason: text("reason"),
    data: jsonb("data"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_entity_idx").on(t.entity, t.entityId), index("audit_created_idx").on(t.createdAt)],
);

export const idempotencyKeys = app.table("idempotency_keys", {
  key: text("key").primaryKey(),
  userId: uuid("user_id"),
  operation: text("operation").notNull(),
  result: jsonb("result"),
  createdAt: createdAt(),
});

// ───────────────────────── Clientes e CRM ─────────────────────────

/** Vendedores que indicam clientes (comissão por litro). Não precisam ser usuários. */
export const sellers = app.table("sellers", {
  id: id(),
  name: text("name").notNull(),
  phone: text("phone").notNull().default(""),
  notes: text("notes").notNull().default(""),
  active: boolean("active").notNull().default(true),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type CustomerResponsible = {
  name?: string;
  document?: string;
  phone?: string;
  email?: string;
  address?: { street?: string; number?: string; complement?: string; district?: string; city?: string; state?: string; zip?: string };
};

export const customers = app.table(
  "customers",
  {
    id: id(),
    kind: text("kind").notNull(), // fixed | event
    name: text("name").notNull(),
    legalName: text("legal_name").notNull().default(""),
    document: text("document").notNull().default(""),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    address: jsonb("address").$type<Address>().notNull().default({}),
    /** Endereço cadastral (Receita/CNPJá). O endereço operacional/entrega fica em `address`. */
    registeredAddress: jsonb("registered_address").$type<Address>().notNull().default({}),
    registry: jsonb("registry").$type<RegistryInfo>(),
    /** Pessoa jurídica: responsável pela empresa (nome, CPF, contato e endereço residencial). */
    responsible: jsonb("responsible").$type<CustomerResponsible>().notNull().default({}),
    contacts: jsonb("contacts").$type<{ name: string; role?: string; phone?: string }[]>().notNull().default([]),
    serviceHours: text("service_hours").notNull().default(""),
    routeDays: integer("route_days").array().notNull().default(sql`'{}'::int[]`),
    paymentTerms: text("payment_terms").notNull().default(""),
    notes: text("notes").notNull().default(""),
    commercialStatus: text("commercial_status").notNull().default("active"),
    salesOwnerId: uuid("sales_owner_id").references(() => users.id),
    /** Vendedor que trouxe o cliente (opcional; base da comissão). */
    sellerId: uuid("seller_id").references(() => sellers.id),
    partnershipStage: text("partnership_stage"),
    funnelStage: text("funnel_stage"),
    leadSource: text("lead_source").notNull().default(""),
    lossReason: text("loss_reason").notNull().default(""),
    nextContactDate: date("next_contact_date"),
    nextAction: text("next_action").notNull().default(""),
    lastInteractionAt: ts("last_interaction_at"),
    mergedIntoId: uuid("merged_into_id"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("customers_document_idx").on(t.document),
    index("customers_phone_idx").on(t.phone),
    index("customers_kind_idx").on(t.kind),
  ],
);

export const customerInteractions = app.table(
  "customer_interactions",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    userId: uuid("user_id").references(() => users.id),
    kind: text("kind").notNull(), // call | whatsapp | visit | email | note | occurrence
    summary: text("summary").notNull(),
    data: jsonb("data"),
    occurredAt: ts("occurred_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("interactions_customer_idx").on(t.customerId)],
);

export const crmTasks = app.table(
  "crm_tasks",
  {
    id: id(),
    customerId: uuid("customer_id").references(() => customers.id),
    assignedTo: uuid("assigned_to").references(() => users.id),
    title: text("title").notNull(),
    dueDate: date("due_date").notNull(),
    doneAt: ts("done_at"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [index("crm_tasks_due_idx").on(t.dueDate)],
);

// ───────────────────────── Produtos e preços ─────────────────────────

export const products = app.table("products", {
  id: id(),
  beerType: text("beer_type").notNull(),
  brand: text("brand").notNull(),
  name: text("name").notNull(),
  status: text("status").notNull().default("active"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const productVariants = app.table(
  "product_variants",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    liters: integer("liters").notNull(),
    costPerLiterE4: integer("cost_per_liter_e4").notNull(),
    priceFixedE4: integer("price_fixed_e4"),
    priceEventE4: integer("price_event_e4"),
    status: text("status").notNull().default("active"),
    version: integer("version").notNull().default(1),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("variants_product_liters_uq").on(t.productId, t.liters)],
);

export const variantPriceHistory = app.table("variant_price_history", {
  id: id(),
  variantId: uuid("variant_id")
    .notNull()
    .references(() => productVariants.id),
  version: integer("version").notNull(),
  costPerLiterE4: integer("cost_per_liter_e4").notNull(),
  priceFixedE4: integer("price_fixed_e4"),
  priceEventE4: integer("price_event_e4"),
  changedBy: uuid("changed_by"),
  reason: text("reason"),
  changedAt: createdAt(),
});

export const customerPrices = app.table(
  "customer_prices",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    variantId: uuid("variant_id").references(() => productVariants.id),
    kind: text("kind").notNull(), // variant | product
    liters: integer("liters").notNull(),
    priceE4: integer("price_e4").notNull(),
    batchId: uuid("batch_id"),
    validFrom: ts("valid_from").notNull().defaultNow(),
    validTo: ts("valid_to"),
    createdBy: uuid("created_by"),
    endedBy: uuid("ended_by"),
    reason: text("reason"),
  },
  (t) => [
    uniqueIndex("customer_prices_active_uq")
      .on(t.customerId, t.productId, t.liters, t.kind)
      .where(sql`valid_to is null`),
  ],
);

// ───────────────────────── Serviços técnicos ─────────────────────────

export const technicalServices = app.table("technical_services", {
  id: id(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  category: text("category").notNull().default("other"),
  priceCents: integer("price_cents").notNull().default(0),
  status: text("status").notNull().default("active"),
  checklist: text("checklist").array().notNull().default(sql`'{}'::text[]`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ───────────────────────── Equipamentos ─────────────────────────

export const equipment = app.table("equipment", {
  id: id(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  code: text("code").notNull().unique(),
  assetTag: text("asset_tag").unique(),
  internalValueCents: integer("internal_value_cents").notNull().default(0),
  serialNumber: text("serial_number").notNull().default(""),
  taps: integer("taps").notNull().default(1),
  weightKg: numeric("weight_kg", { precision: 8, scale: 2 }),
  specs: text("specs").notNull().default(""),
  condition: text("condition").notNull().default("bom"),
  status: text("status").notNull().default("available"),
  currentCustomerId: uuid("current_customer_id").references(() => customers.id),
  currentOrderId: uuid("current_order_id"),
  currentLocation: text("current_location").notNull().default("Depósito"),
  custodySince: ts("custody_since"),
  expectedReturnDate: date("expected_return_date"),
  responsibleUserId: uuid("responsible_user_id").references(() => users.id),
  version: integer("version").notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const equipmentMovements = app.table(
  "equipment_movements",
  {
    id: id(),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id),
    kind: text("kind").notNull(),
    orderId: uuid("order_id"),
    customerId: uuid("customer_id"),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    location: text("location"),
    responsibleUserId: uuid("responsible_user_id"),
    notes: text("notes"),
    userId: uuid("user_id"),
    occurredAt: ts("occurred_at").notNull().defaultNow(),
  },
  (t) => [index("equipment_movements_eq_idx").on(t.equipmentId)],
);

export const equipmentReservations = app.table(
  "equipment_reservations",
  {
    id: id(),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id),
    orderId: uuid("order_id"),
    mode: text("mode").notNull(), // temporary | fixed
    period: tstzrange("period").notNull(),
    status: text("status").notNull().default("active"), // active | released | completed
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [index("equipment_reservations_eq_idx").on(t.equipmentId)],
);

// ───────────────────────── Pedidos ─────────────────────────

export const orders = app.table(
  "orders",
  {
    id: id(),
    number: serial("number").notNull().unique(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    customerKind: text("customer_kind").notNull(),
    status: text("status").notNull().default("draft"),
    orderDate: date("order_date").notNull(),
    eventDate: date("event_date"),
    eventStart: text("event_start"),
    eventEnd: text("event_end"),
    eventLocation: text("event_location").notNull().default(""),
    deliveryAddress: jsonb("delivery_address").$type<Address>().notNull().default({}),
    /** Dados do cliente congelados na confirmação (PDF/histórico não mudam com atualizações cadastrais). */
    customerSnapshot: jsonb("customer_snapshot").$type<CustomerSnapshot>(),
    deliveryDate: date("delivery_date"),
    deliveryWindowStart: text("delivery_window_start"),
    deliveryWindowEnd: text("delivery_window_end"),
    pickupDate: date("pickup_date"),
    pickupTime: text("pickup_time"),
    onsiteContactName: text("onsite_contact_name").notNull().default(""),
    onsiteContactPhone: text("onsite_contact_phone").notNull().default(""),
    driverId: uuid("driver_id").references(() => users.id),
    deliveryNotes: text("delivery_notes").notNull().default(""),
    internalNotes: text("internal_notes").notNull().default(""),
    deliveryFeeCents: integer("delivery_fee_cents").notNull().default(0),
    additions: jsonb("additions").$type<{ label: string; amountCents: number; serviceId?: string | null }[]>().notNull().default([]),
    discountType: text("discount_type"),
    discountValue: integer("discount_value").notNull().default(0),
    discountBase: text("discount_base").notNull().default("products"),
    totals: jsonb("totals"),
    dueTotalCents: integer("due_total_cents").notNull().default(0),
    consignedPotentialCents: integer("consigned_potential_cents").notNull().default(0),
    paymentPlan: jsonb("payment_plan").notNull().default([]),
    version: integer("version").notNull().default(1),
    confirmedAt: ts("confirmed_at"),
    confirmedBy: uuid("confirmed_by"),
    dispatchedAt: ts("dispatched_at"),
    deliveredAt: ts("delivered_at"),
    closedAt: ts("closed_at"),
    cancelledAt: ts("cancelled_at"),
    cancelledBy: uuid("cancelled_by"),
    cancelReason: text("cancel_reason"),
    /** Exclusão lógica: some das listas; os lançamentos (estoque, financeiro) ficam no histórico. */
    deletedAt: ts("deleted_at"),
    deletedBy: uuid("deleted_by"),
    deleteReason: text("delete_reason"),
    /** Código do pedido no sistema de origem (importação). */
    externalRef: text("external_ref"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("orders_customer_idx").on(t.customerId),
    index("orders_date_idx").on(t.orderDate),
    index("orders_status_idx").on(t.status),
    index("orders_driver_idx").on(t.driverId),
  ],
);

export const orderItems = app.table(
  "order_items",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id),
    liters: integer("liters").notNull(),
    modality: text("modality").notNull(), // sale | consignment | bonus
    quantity: integer("quantity").notNull(),
    priceBasis: text("price_basis").notNull(), // liter | barrel
    pricePerLiterE4: integer("price_per_liter_e4").notNull(),
    barrelCents: integer("barrel_cents").notNull(),
    priceOrigin: text("price_origin").notNull(),
    priceRuleRef: text("price_rule_ref").notNull(),
    costPerLiterE4: integer("cost_per_liter_e4").notNull(),
    lineCents: integer("line_cents").notNull(),
    costCents: integer("cost_cents").notNull(),
    manualBy: uuid("manual_by"),
    manualReason: text("manual_reason"),
    belowMarginBy: uuid("below_margin_by"),
    belowMarginReason: text("below_margin_reason"),
    snapshot: jsonb("snapshot"),
  },
  (t) => [index("order_items_order_idx").on(t.orderId)],
);

export const orderServices = app.table(
  "order_services",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => technicalServices.id),
    description: text("description").notNull(),
    quantity: integer("quantity").notNull().default(1),
    unitCents: integer("unit_cents").notNull().default(0),
    charged: boolean("charged").notNull().default(true),
    responsibleId: uuid("responsible_id").references(() => users.id),
    scheduledDate: date("scheduled_date"),
    equipmentId: uuid("equipment_id").references(() => equipment.id),
    status: text("status").notNull().default("scheduled"),
    doneAt: ts("done_at"),
    executionNotes: text("execution_notes").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("order_services_order_idx").on(t.orderId)],
);

export const orderEquipment = app.table(
  "order_equipment",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id),
    mode: text("mode").notNull(), // temporary | fixed
    startAt: ts("start_at").notNull(),
    endAt: ts("end_at"),
    location: text("location").notNull().default(""),
    responsibleId: uuid("responsible_id").references(() => users.id),
    reservationId: uuid("reservation_id"),
    status: text("status").notNull().default("planned"), // planned | reserved | out | returned | fixed | withdrawn | cancelled
    createdAt: createdAt(),
  },
  (t) => [index("order_equipment_order_idx").on(t.orderId)],
);

// ───────────────────────── Consignação ─────────────────────────

export const consignmentLines = app.table(
  "consignment_lines",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    orderItemId: uuid("order_item_id")
      .notNull()
      .unique()
      .references(() => orderItems.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id),
    liters: integer("liters").notNull(),
    unitCents: integer("unit_cents").notNull(),
    costPerLiterE4: integer("cost_per_liter_e4").notNull(),
    delivered: integer("delivered").notNull().default(0),
    consumed: integer("consumed").notNull().default(0),
    returnedOk: integer("returned_ok").notNull().default(0),
    returnedLoss: integer("returned_loss").notNull().default(0),
    emptiesReturned: integer("empties_returned").notNull().default(0),
    deliveredAt: ts("delivered_at"),
    expectedPickupDate: date("expected_pickup_date"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("consignment_lines_order_idx").on(t.orderId), index("consignment_lines_customer_idx").on(t.customerId)],
);

export const consignmentEvents = app.table("consignment_events", {
  id: id(),
  lineId: uuid("line_id")
    .notNull()
    .references(() => consignmentLines.id),
  orderId: uuid("order_id").notNull(),
  kind: text("kind").notNull(),
  quantity: integer("quantity").notNull(),
  condition: text("condition"),
  chargeId: uuid("charge_id"),
  isCorrection: boolean("is_correction").notNull().default(false),
  reason: text("reason"),
  userId: uuid("user_id"),
  idempotencyKey: text("idempotency_key").unique(),
  createdAt: createdAt(),
});

// ───────────────────────── Financeiro ─────────────────────────

export const charges = app.table(
  "charges",
  {
    id: id(),
    orderId: uuid("order_id").references(() => orders.id),
    customerId: uuid("customer_id").references(() => customers.id),
    consignmentLineId: uuid("consignment_line_id"),
    consignmentEventId: uuid("consignment_event_id"),
    kind: text("kind").notNull(), // order | consignment
    description: text("description").notNull(),
    amountCents: integer("amount_cents").notNull(),
    dueDate: date("due_date"),
    competenceDate: date("competence_date").notNull(),
    boletoCode: text("boleto_code"),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [
    index("charges_order_idx").on(t.orderId),
    uniqueIndex("charges_order_main_uq").on(t.orderId).where(sql`kind = 'order' and cancelled_at is null`),
  ],
);

export const chargeAdjustments = app.table("charge_adjustments", {
  id: id(),
  chargeId: uuid("charge_id")
    .notNull()
    .references(() => charges.id),
  previousCents: integer("previous_cents").notNull(),
  newCents: integer("new_cents").notNull(),
  reason: text("reason").notNull(),
  userId: uuid("user_id"),
  createdAt: createdAt(),
});

export const payments = app.table(
  "payments",
  {
    id: id(),
    orderId: uuid("order_id").references(() => orders.id),
    customerId: uuid("customer_id").references(() => customers.id),
    amountCents: integer("amount_cents").notNull(),
    method: text("method").notNull(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => financialAccounts.id),
    receivedOn: date("received_on").notNull(),
    reference: text("reference").notNull().default(""),
    notes: text("notes").notNull().default(""),
    installments: integer("installments").notNull().default(1),
    interestCents: integer("interest_cents").notNull().default(0),
    feeCents: integer("fee_cents"),
    netExpectedCents: integer("net_expected_cents"),
    excessCents: integer("excess_cents").notNull().default(0),
    status: text("status").notNull().default("valid"), // valid | reversed | reversal
    reversalOfId: uuid("reversal_of_id"),
    reversalReason: text("reversal_reason"),
    userId: uuid("user_id"),
    idempotencyKey: text("idempotency_key").unique(),
    createdAt: createdAt(),
  },
  (t) => [index("payments_order_idx").on(t.orderId), index("payments_received_idx").on(t.receivedOn)],
);

export const paymentAllocations = app.table(
  "payment_allocations",
  {
    id: id(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => payments.id),
    chargeId: uuid("charge_id")
      .notNull()
      .references(() => charges.id),
    amountCents: integer("amount_cents").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("allocations_charge_idx").on(t.chargeId), index("allocations_payment_idx").on(t.paymentId)],
);

export const cardReceivables = app.table("card_receivables", {
  id: id(),
  paymentId: uuid("payment_id")
    .notNull()
    .unique()
    .references(() => payments.id),
  grossCents: integer("gross_cents").notNull(),
  feeCents: integer("fee_cents").notNull().default(0),
  netCents: integer("net_cents").notNull(),
  expectedDate: date("expected_date").notNull(),
  settledOn: date("settled_on"),
  settledNetCents: integer("settled_net_cents"),
  settlementAccountId: uuid("settlement_account_id"),
  status: text("status").notNull().default("pending"), // pending | settled | reversed
  createdAt: createdAt(),
});

export const expenses = app.table(
  "expenses",
  {
    id: id(),
    description: text("description").notNull(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => financeCategories.id),
    supplier: text("supplier").notNull().default(""),
    competenceDate: date("competence_date").notNull(),
    dueDate: date("due_date").notNull(),
    amountCents: integer("amount_cents").notNull(),
    status: text("status").notNull().default("open"), // open | paid | cancelled
    paidOn: date("paid_on"),
    accountId: uuid("account_id").references(() => financialAccounts.id),
    notes: text("notes").notNull().default(""),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [index("expenses_due_idx").on(t.dueDate)],
);

export const transfers = app.table("transfers", {
  id: id(),
  fromAccountId: uuid("from_account_id")
    .notNull()
    .references(() => financialAccounts.id),
  toAccountId: uuid("to_account_id")
    .notNull()
    .references(() => financialAccounts.id),
  amountCents: integer("amount_cents").notNull(),
  occurredOn: date("occurred_on").notNull(),
  description: text("description").notNull().default(""),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

export const cashMovements = app.table(
  "cash_movements",
  {
    id: id(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => financialAccounts.id),
    direction: text("direction").notNull(), // in | out
    amountCents: integer("amount_cents").notNull(),
    occurredOn: date("occurred_on").notNull(),
    kind: text("kind").notNull(), // payment | reversal | expense | transfer | card_settlement | adjustment
    paymentId: uuid("payment_id"),
    expenseId: uuid("expense_id"),
    transferId: uuid("transfer_id"),
    receivableId: uuid("receivable_id"),
    categoryId: uuid("category_id"),
    description: text("description").notNull().default(""),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [index("cash_movements_account_idx").on(t.accountId, t.occurredOn)],
);

export const revenueEntries = app.table(
  "revenue_entries",
  {
    id: id(),
    orderId: uuid("order_id").notNull(),
    orderItemId: uuid("order_item_id"),
    consignmentEventId: uuid("consignment_event_id"),
    kind: text("kind").notNull(), // sale | consignment | service | fee | discount | reversal
    amountCents: integer("amount_cents").notNull(),
    recognizedOn: date("recognized_on").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("revenue_recognized_idx").on(t.recognizedOn)],
);

export const cogsEntries = app.table(
  "cogs_entries",
  {
    id: id(),
    orderId: uuid("order_id").notNull(),
    orderItemId: uuid("order_item_id"),
    consignmentEventId: uuid("consignment_event_id"),
    kind: text("kind").notNull(), // sale | consignment | bonus | reversal
    quantity: integer("quantity").notNull(),
    liters: integer("liters").notNull(),
    costCents: integer("cost_cents").notNull(),
    recognizedOn: date("recognized_on").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("cogs_recognized_idx").on(t.recognizedOn)],
);

// ───────────────────────── Estoque ─────────────────────────

export const stockMovements = app.table(
  "stock_movements",
  {
    id: id(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id),
    kind: text("kind").notNull(),
    physicalDelta: integer("physical_delta").notNull().default(0),
    reservedDelta: integer("reserved_delta").notNull().default(0),
    orderId: uuid("order_id"),
    orderItemId: uuid("order_item_id"),
    countId: uuid("count_id"),
    consignmentEventId: uuid("consignment_event_id"),
    reason: text("reason"),
    userId: uuid("user_id"),
    idempotencyKey: text("idempotency_key").unique(),
    occurredAt: ts("occurred_at").notNull().defaultNow(),
  },
  (t) => [index("stock_movements_variant_idx").on(t.variantId, t.occurredAt), index("stock_movements_order_idx").on(t.orderId)],
);

export const containerMovements = app.table(
  "container_movements",
  {
    id: id(),
    liters: integer("liters").notNull(),
    kind: text("kind").notNull(), // out | empty_return | full_return | loss
    /** Variação de vasilhames em poder do cliente (+ saiu, − voltou). */
    quantity: integer("quantity").notNull(),
    customerId: uuid("customer_id").references(() => customers.id),
    orderId: uuid("order_id"),
    consignmentEventId: uuid("consignment_event_id"),
    userId: uuid("user_id"),
    notes: text("notes"),
    idempotencyKey: text("idempotency_key").unique(),
    occurredAt: ts("occurred_at").notNull().defaultNow(),
  },
  (t) => [index("container_movements_customer_idx").on(t.customerId)],
);

export const stockCounts = app.table("stock_counts", {
  id: id(),
  number: serial("number").notNull().unique(),
  status: text("status").notNull().default("open"), // open | review | approved | cancelled
  cutoffAt: ts("cutoff_at").notNull(),
  notes: text("notes").notNull().default(""),
  openedBy: uuid("opened_by"),
  openedAt: createdAt(),
  submittedAt: ts("submitted_at"),
  submittedBy: uuid("submitted_by"),
  approvedAt: ts("approved_at"),
  approvedBy: uuid("approved_by"),
  version: integer("version").notNull().default(1),
});

export const stockCountLines = app.table(
  "stock_count_lines",
  {
    id: id(),
    countId: uuid("count_id")
      .notNull()
      .references(() => stockCounts.id),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id),
    referenceQty: integer("reference_qty").notNull(),
    countedQty: integer("counted_qty"),
    countedBy: uuid("counted_by"),
    countedAt: ts("counted_at"),
    justification: text("justification").notNull().default(""),
    adjustmentQty: integer("adjustment_qty"),
  },
  (t) => [uniqueIndex("count_lines_uq").on(t.countId, t.variantId)],
);

// ───────────────────────── Agenda e rotas ─────────────────────────

export const routes = app.table(
  "routes",
  {
    id: id(),
    routeDate: date("route_date").notNull(),
    driverId: uuid("driver_id")
      .notNull()
      .references(() => users.id),
    status: text("status").notNull().default("planned"), // planned | released | executed
    startTime: text("start_time").notNull().default("07:30"),
    totalKm: numeric("total_km", { precision: 8, scale: 1 }),
    plan: jsonb("plan"),
    createdBy: uuid("created_by"),
    releasedAt: ts("released_at"),
    executedAt: ts("executed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("routes_date_driver_uq").on(t.routeDate, t.driverId)],
);

export const agendaTasks = app.table(
  "agenda_tasks",
  {
    id: id(),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("planned"),
    source: text("source").notNull().default("manual"), // order | crm | manual
    title: text("title").notNull(),
    orderId: uuid("order_id"),
    orderServiceId: uuid("order_service_id"),
    orderEquipmentId: uuid("order_equipment_id"),
    crmTaskId: uuid("crm_task_id"),
    customerId: uuid("customer_id").references(() => customers.id),
    equipmentId: uuid("equipment_id"),
    assignedTo: uuid("assigned_to").references(() => users.id),
    scheduledDate: date("scheduled_date").notNull(),
    windowStart: text("window_start"),
    windowEnd: text("window_end"),
    durationMin: integer("duration_min").notNull().default(20),
    priority: integer("priority").notNull().default(0),
    address: jsonb("address").$type<Address>().notNull().default({}),
    notes: text("notes").notNull().default(""),
    resultNotes: text("result_notes").notNull().default(""),
    result: jsonb("result"),
    doneAt: ts("done_at"),
    doneBy: uuid("done_by"),
    routeId: uuid("route_id"),
    routeSeq: integer("route_seq"),
    locked: boolean("locked").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("agenda_date_idx").on(t.scheduledDate),
    index("agenda_assigned_idx").on(t.assignedTo),
    index("agenda_order_idx").on(t.orderId),
  ],
);

// ───────────────────────── Consultas de CNPJ ─────────────────────────

/** Consultas à CNPJá: só o resultado mapeado (nunca resposta bruta nem chave). */
export const cnpjLookups = app.table(
  "cnpj_lookups",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id),
    taxId: text("tax_id").notNull(),
    mode: text("mode").notNull(),
    purpose: text("purpose").notNull().default("basic"), // basic | fiscal | online
    outcome: text("outcome").notNull(), // found | not_found | error | reused
    result: jsonb("result").$type<import("@/domain/registry").RegistryData>(),
    dataUpdatedAt: ts("data_updated_at"),
    stale: boolean("stale").notNull().default(false),
    cost: integer("cost"),
    createdAt: createdAt(),
  },
  (t) => [index("cnpj_lookups_tax_idx").on(t.taxId, t.createdAt), index("cnpj_lookups_user_idx").on(t.userId, t.createdAt)],
);

// ─────────────── Ponte financeira (docs/ponte-financeira.md) ───────────────

export const ponteSaida = app.table("ponte_saida", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  tipo: text("tipo").notNull(), // cliente | titulo | pagamento
  entidadeId: uuid("entidade_id").notNull(),
  criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
});

export const ponteDestino = app.table("ponte_destino", {
  sigla: text("sigla").primaryKey(),
  cursor: bigint("cursor", { mode: "number" }).notNull().default(0),
  ultimoEnvioEm: ts("ultimo_envio_em"),
  ultimoSucessoEm: ts("ultimo_sucesso_em"),
  ultimoErro: text("ultimo_erro"),
  falhas: integer("falhas").notNull().default(0),
  proximaTentativaEm: ts("proxima_tentativa_em"),
  conferidoAte: ts("conferido_ate"),
  ultimaConferencia: jsonb("ultima_conferencia").$type<{ em: string; verificados: number; divergentes: number; erro?: string }>(),
});

export const ponteEntrada = app.table("ponte_entrada", {
  eventoId: text("evento_id").primaryKey(),
  origem: text("origem").notNull(),
  tipo: text("tipo").notNull(),
  recebidoEm: timestamp("recebido_em", { withTimezone: true }).notNull().defaultNow(),
  resultado: text("resultado").notNull(), // ok | ignorado | erro
  mensagem: text("mensagem").notNull().default(""),
});

export const ponteVinculo = app.table("ponte_vinculo", {
  id: id(),
  origem: text("origem").notNull(),
  tipo: text("tipo").notNull(),
  refExterna: text("ref_externa").notNull().unique(),
  idLocal: uuid("id_local"),
  resumo: jsonb("resumo").$type<{ nome?: string; documento?: string | null; telefone?: string; tipo?: "fixed" | "event" }>().notNull().default({}),
  ignorado: boolean("ignorado").notNull().default(false),
  criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp("atualizado_em", { withTimezone: true }).notNull().defaultNow(),
});

export const ponteErro = app.table("ponte_erro", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  sentido: text("sentido").notNull(), // envio | recebimento
  sistema: text("sistema").notNull(),
  tipo: text("tipo").notNull(),
  entidadeId: uuid("entidade_id"),
  eventoId: text("evento_id"),
  mensagem: text("mensagem").notNull(),
  criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
  resolvidoEm: ts("resolvido_em"),
});

export const ponteConfig = app.table("ponte_config", {
  id: integer("id").primaryKey().default(1),
  contaBaixasId: uuid("conta_baixas_id").references(() => financialAccounts.id),
  atualizadoEm: timestamp("atualizado_em", { withTimezone: true }).notNull().defaultNow(),
});

/** Boletos emitidos em outro sistema (JK GESTÃO) para pedidos do DISK CHOPP. Só leitura aqui. */
export const ponteBoleto = app.table("ponte_boleto", {
  id: uuid("id").primaryKey().defaultRandom(),
  origem: text("origem").notNull(),
  ref: text("ref").notNull().unique(),
  orderId: uuid("order_id").notNull().references(() => orders.id),
  parcela: integer("parcela"),
  numeroDocumento: text("numero_documento"),
  nossoNumero: text("nosso_numero"),
  banco: text("banco"),
  linhaDigitavel: text("linha_digitavel"),
  codigoBarras: text("codigo_barras"),
  emissao: date("emissao"),
  vencimento: date("vencimento"),
  valorCents: bigint("valor_cents", { mode: "number" }).notNull().default(0),
  situacao: text("situacao").notNull(),
  atualizadoOrigem: timestamp("atualizado_origem", { withTimezone: true }),
  criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp("atualizado_em", { withTimezone: true }).notNull().defaultNow(),
});
