CREATE SCHEMA "app";
--> statement-breakpoint
CREATE TABLE "app"."agenda_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"title" text NOT NULL,
	"order_id" uuid,
	"order_service_id" uuid,
	"order_equipment_id" uuid,
	"crm_task_id" uuid,
	"customer_id" uuid,
	"equipment_id" uuid,
	"assigned_to" uuid,
	"scheduled_date" date NOT NULL,
	"window_start" text,
	"window_end" text,
	"duration_min" integer DEFAULT 20 NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"address" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"result_notes" text DEFAULT '' NOT NULL,
	"result" jsonb,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"route_id" uuid,
	"route_seq" integer,
	"locked" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text,
	"reason" text,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."auth_credentials" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"password_hash" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."card_receivables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"gross_cents" integer NOT NULL,
	"fee_cents" integer DEFAULT 0 NOT NULL,
	"net_cents" integer NOT NULL,
	"expected_date" date NOT NULL,
	"settled_on" date,
	"settled_net_cents" integer,
	"settlement_account_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_receivables_payment_id_unique" UNIQUE("payment_id")
);
--> statement-breakpoint
CREATE TABLE "app"."cash_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"occurred_on" date NOT NULL,
	"kind" text NOT NULL,
	"payment_id" uuid,
	"expense_id" uuid,
	"transfer_id" uuid,
	"receivable_id" uuid,
	"category_id" uuid,
	"description" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."charge_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"charge_id" uuid NOT NULL,
	"previous_cents" integer NOT NULL,
	"new_cents" integer NOT NULL,
	"reason" text NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid,
	"customer_id" uuid,
	"consignment_line_id" uuid,
	"consignment_event_id" uuid,
	"kind" text NOT NULL,
	"description" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"due_date" date,
	"competence_date" date NOT NULL,
	"boleto_code" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."cogs_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid,
	"consignment_event_id" uuid,
	"kind" text NOT NULL,
	"quantity" integer NOT NULL,
	"liters" integer NOT NULL,
	"cost_cents" integer NOT NULL,
	"recognized_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."company_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"legal_name" text DEFAULT 'JK CHOPP LTDA' NOT NULL,
	"trade_name" text DEFAULT 'JK CHOPP' NOT NULL,
	"document" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"state" text DEFAULT '' NOT NULL,
	"zip" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"website" text DEFAULT '' NOT NULL,
	"logo_data" text,
	"pix_key" text DEFAULT '' NOT NULL,
	"pix_key_type" text DEFAULT 'cnpj' NOT NULL,
	"min_margin_bps" integer DEFAULT 2000 NOT NULL,
	"credit_policy" jsonb NOT NULL,
	"boleto_default_days" integer DEFAULT 15 NOT NULL,
	"route_prefs" jsonb NOT NULL,
	"crm_prefs" jsonb NOT NULL,
	"containers_enabled" boolean DEFAULT true NOT NULL,
	"allow_negative_stock" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "app"."consignment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"line_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"quantity" integer NOT NULL,
	"condition" text,
	"charge_id" uuid,
	"is_correction" boolean DEFAULT false NOT NULL,
	"reason" text,
	"user_id" uuid,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consignment_events_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "app"."consignment_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"liters" integer NOT NULL,
	"unit_cents" integer NOT NULL,
	"cost_per_liter_e4" integer NOT NULL,
	"delivered" integer DEFAULT 0 NOT NULL,
	"consumed" integer DEFAULT 0 NOT NULL,
	"returned_ok" integer DEFAULT 0 NOT NULL,
	"returned_loss" integer DEFAULT 0 NOT NULL,
	"empties_returned" integer DEFAULT 0 NOT NULL,
	"delivered_at" timestamp with time zone,
	"expected_pickup_date" date,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consignment_lines_order_item_id_unique" UNIQUE("order_item_id")
);
--> statement-breakpoint
CREATE TABLE "app"."container_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"liters" integer NOT NULL,
	"kind" text NOT NULL,
	"quantity" integer NOT NULL,
	"customer_id" uuid,
	"order_id" uuid,
	"consignment_event_id" uuid,
	"user_id" uuid,
	"notes" text,
	"idempotency_key" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "container_movements_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "app"."crm_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid,
	"assigned_to" uuid,
	"title" text NOT NULL,
	"due_date" date NOT NULL,
	"done_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."customer_interactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"user_id" uuid,
	"kind" text NOT NULL,
	"summary" text NOT NULL,
	"data" jsonb,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."customer_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"kind" text NOT NULL,
	"liters" integer NOT NULL,
	"price_e4" integer NOT NULL,
	"batch_id" uuid,
	"valid_from" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_to" timestamp with time zone,
	"created_by" uuid,
	"ended_by" uuid,
	"reason" text
);
--> statement-breakpoint
CREATE TABLE "app"."customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"legal_name" text DEFAULT '' NOT NULL,
	"document" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"address" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"contacts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"service_hours" text DEFAULT '' NOT NULL,
	"route_days" integer[] DEFAULT '{}'::int[] NOT NULL,
	"payment_terms" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"commercial_status" text DEFAULT 'active' NOT NULL,
	"sales_owner_id" uuid,
	"partnership_stage" text,
	"funnel_stage" text,
	"lead_source" text DEFAULT '' NOT NULL,
	"loss_reason" text DEFAULT '' NOT NULL,
	"next_contact_date" date,
	"next_action" text DEFAULT '' NOT NULL,
	"last_interaction_at" timestamp with time zone,
	"merged_into_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."equipment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"code" text NOT NULL,
	"asset_tag" text,
	"internal_value_cents" integer DEFAULT 0 NOT NULL,
	"serial_number" text DEFAULT '' NOT NULL,
	"taps" integer DEFAULT 1 NOT NULL,
	"weight_kg" numeric(8, 2),
	"specs" text DEFAULT '' NOT NULL,
	"condition" text DEFAULT 'bom' NOT NULL,
	"status" text DEFAULT 'available' NOT NULL,
	"current_customer_id" uuid,
	"current_order_id" uuid,
	"current_location" text DEFAULT 'Depósito' NOT NULL,
	"custody_since" timestamp with time zone,
	"expected_return_date" date,
	"responsible_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "equipment_code_unique" UNIQUE("code"),
	CONSTRAINT "equipment_asset_tag_unique" UNIQUE("asset_tag")
);
--> statement-breakpoint
CREATE TABLE "app"."equipment_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"order_id" uuid,
	"customer_id" uuid,
	"from_status" text,
	"to_status" text,
	"location" text,
	"responsible_user_id" uuid,
	"notes" text,
	"user_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."equipment_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL,
	"order_id" uuid,
	"mode" text NOT NULL,
	"period" "tstzrange" NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"description" text NOT NULL,
	"category_id" uuid NOT NULL,
	"supplier" text DEFAULT '' NOT NULL,
	"competence_date" date NOT NULL,
	"due_date" date NOT NULL,
	"amount_cents" integer NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"paid_on" date,
	"account_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."finance_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"system_key" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_categories_system_key_unique" UNIQUE("system_key")
);
--> statement-breakpoint
CREATE TABLE "app"."financial_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"opening_balance_cents" integer DEFAULT 0 NOT NULL,
	"is_default_for" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."idempotency_keys" (
	"key" text PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"operation" text NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"purpose" text DEFAULT 'invite' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invitations_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "app"."login_attempts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"success" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."order_equipment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone,
	"location" text DEFAULT '' NOT NULL,
	"responsible_id" uuid,
	"reservation_id" uuid,
	"status" text DEFAULT 'planned' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"liters" integer NOT NULL,
	"modality" text NOT NULL,
	"quantity" integer NOT NULL,
	"price_basis" text NOT NULL,
	"price_per_liter_e4" integer NOT NULL,
	"barrel_cents" integer NOT NULL,
	"price_origin" text NOT NULL,
	"price_rule_ref" text NOT NULL,
	"cost_per_liter_e4" integer NOT NULL,
	"line_cents" integer NOT NULL,
	"cost_cents" integer NOT NULL,
	"manual_by" uuid,
	"manual_reason" text,
	"below_margin_by" uuid,
	"below_margin_reason" text,
	"snapshot" jsonb
);
--> statement-breakpoint
CREATE TABLE "app"."order_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"description" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_cents" integer DEFAULT 0 NOT NULL,
	"charged" boolean DEFAULT true NOT NULL,
	"responsible_id" uuid,
	"scheduled_date" date,
	"equipment_id" uuid,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"done_at" timestamp with time zone,
	"execution_notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"customer_id" uuid NOT NULL,
	"customer_kind" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"order_date" date NOT NULL,
	"event_date" date,
	"event_start" text,
	"event_end" text,
	"event_location" text DEFAULT '' NOT NULL,
	"delivery_address" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"delivery_date" date,
	"delivery_window_start" text,
	"delivery_window_end" text,
	"pickup_date" date,
	"pickup_time" text,
	"onsite_contact_name" text DEFAULT '' NOT NULL,
	"onsite_contact_phone" text DEFAULT '' NOT NULL,
	"driver_id" uuid,
	"delivery_notes" text DEFAULT '' NOT NULL,
	"internal_notes" text DEFAULT '' NOT NULL,
	"delivery_fee_cents" integer DEFAULT 0 NOT NULL,
	"additions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"discount_type" text,
	"discount_value" integer DEFAULT 0 NOT NULL,
	"discount_base" text DEFAULT 'products' NOT NULL,
	"totals" jsonb,
	"due_total_cents" integer DEFAULT 0 NOT NULL,
	"consigned_potential_cents" integer DEFAULT 0 NOT NULL,
	"payment_plan" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" uuid,
	"dispatched_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_number_unique" UNIQUE("number")
);
--> statement-breakpoint
CREATE TABLE "app"."payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"charge_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid,
	"customer_id" uuid,
	"amount_cents" integer NOT NULL,
	"method" text NOT NULL,
	"account_id" uuid NOT NULL,
	"received_on" date NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"installments" integer DEFAULT 1 NOT NULL,
	"interest_cents" integer DEFAULT 0 NOT NULL,
	"fee_cents" integer,
	"net_expected_cents" integer,
	"excess_cents" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'valid' NOT NULL,
	"reversal_of_id" uuid,
	"reversal_reason" text,
	"user_id" uuid,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "app"."product_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"liters" integer NOT NULL,
	"cost_per_liter_e4" integer NOT NULL,
	"price_fixed_e4" integer,
	"price_event_e4" integer,
	"status" text DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"beer_type" text NOT NULL,
	"brand" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."revenue_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid,
	"consignment_event_id" uuid,
	"kind" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"recognized_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"privileged" boolean DEFAULT false NOT NULL,
	"system" boolean DEFAULT false NOT NULL,
	"permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roles_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "app"."routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"route_date" date NOT NULL,
	"driver_id" uuid NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"start_time" text DEFAULT '07:30' NOT NULL,
	"total_km" numeric(8, 1),
	"plan" jsonb,
	"created_by" uuid,
	"released_at" timestamp with time zone,
	"executed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"user_agent" text,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "app"."stock_count_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"count_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"reference_qty" integer NOT NULL,
	"counted_qty" integer,
	"counted_by" uuid,
	"counted_at" timestamp with time zone,
	"justification" text DEFAULT '' NOT NULL,
	"adjustment_qty" integer
);
--> statement-breakpoint
CREATE TABLE "app"."stock_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" serial NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"cutoff_at" timestamp with time zone NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"opened_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "stock_counts_number_unique" UNIQUE("number")
);
--> statement-breakpoint
CREATE TABLE "app"."stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"variant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"physical_delta" integer DEFAULT 0 NOT NULL,
	"reserved_delta" integer DEFAULT 0 NOT NULL,
	"order_id" uuid,
	"order_item_id" uuid,
	"count_id" uuid,
	"consignment_event_id" uuid,
	"reason" text,
	"user_id" uuid,
	"idempotency_key" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "app"."technical_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"category" text DEFAULT 'other' NOT NULL,
	"price_cents" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"checklist" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"from_account_id" uuid NOT NULL,
	"to_account_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"occurred_on" date NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"sector" text DEFAULT '' NOT NULL,
	"job_title" text DEFAULT '' NOT NULL,
	"role_id" uuid NOT NULL,
	"status" text DEFAULT 'invited' NOT NULL,
	"theme" text DEFAULT 'system' NOT NULL,
	"auth_user_id" uuid,
	"is_demo" boolean DEFAULT false NOT NULL,
	"last_login_at" timestamp with time zone,
	"deactivated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_auth_user_id_unique" UNIQUE("auth_user_id")
);
--> statement-breakpoint
CREATE TABLE "app"."variant_price_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"variant_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"cost_per_liter_e4" integer NOT NULL,
	"price_fixed_e4" integer,
	"price_event_e4" integer,
	"changed_by" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."agenda_tasks" ADD CONSTRAINT "agenda_tasks_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "app"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agenda_tasks" ADD CONSTRAINT "agenda_tasks_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."auth_credentials" ADD CONSTRAINT "auth_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."card_receivables" ADD CONSTRAINT "card_receivables_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "app"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."cash_movements" ADD CONSTRAINT "cash_movements_account_id_financial_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."financial_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."charge_adjustments" ADD CONSTRAINT "charge_adjustments_charge_id_charges_id_fk" FOREIGN KEY ("charge_id") REFERENCES "app"."charges"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."charges" ADD CONSTRAINT "charges_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."charges" ADD CONSTRAINT "charges_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "app"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."consignment_events" ADD CONSTRAINT "consignment_events_line_id_consignment_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "app"."consignment_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."consignment_lines" ADD CONSTRAINT "consignment_lines_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."consignment_lines" ADD CONSTRAINT "consignment_lines_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "app"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."consignment_lines" ADD CONSTRAINT "consignment_lines_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "app"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."consignment_lines" ADD CONSTRAINT "consignment_lines_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "app"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."container_movements" ADD CONSTRAINT "container_movements_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "app"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."crm_tasks" ADD CONSTRAINT "crm_tasks_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "app"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."crm_tasks" ADD CONSTRAINT "crm_tasks_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."customer_interactions" ADD CONSTRAINT "customer_interactions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "app"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."customer_interactions" ADD CONSTRAINT "customer_interactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."customer_prices" ADD CONSTRAINT "customer_prices_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "app"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."customer_prices" ADD CONSTRAINT "customer_prices_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "app"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."customer_prices" ADD CONSTRAINT "customer_prices_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "app"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."customers" ADD CONSTRAINT "customers_sales_owner_id_users_id_fk" FOREIGN KEY ("sales_owner_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."equipment" ADD CONSTRAINT "equipment_current_customer_id_customers_id_fk" FOREIGN KEY ("current_customer_id") REFERENCES "app"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."equipment" ADD CONSTRAINT "equipment_responsible_user_id_users_id_fk" FOREIGN KEY ("responsible_user_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."equipment_movements" ADD CONSTRAINT "equipment_movements_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "app"."equipment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."equipment_reservations" ADD CONSTRAINT "equipment_reservations_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "app"."equipment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."expenses" ADD CONSTRAINT "expenses_category_id_finance_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "app"."finance_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."expenses" ADD CONSTRAINT "expenses_account_id_financial_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."financial_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."invitations" ADD CONSTRAINT "invitations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_equipment" ADD CONSTRAINT "order_equipment_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_equipment" ADD CONSTRAINT "order_equipment_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "app"."equipment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_equipment" ADD CONSTRAINT "order_equipment_responsible_id_users_id_fk" FOREIGN KEY ("responsible_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_items" ADD CONSTRAINT "order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "app"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_items" ADD CONSTRAINT "order_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "app"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_services" ADD CONSTRAINT "order_services_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_services" ADD CONSTRAINT "order_services_service_id_technical_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "app"."technical_services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_services" ADD CONSTRAINT "order_services_responsible_id_users_id_fk" FOREIGN KEY ("responsible_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_services" ADD CONSTRAINT "order_services_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "app"."equipment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "app"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD CONSTRAINT "orders_driver_id_users_id_fk" FOREIGN KEY ("driver_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "app"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payment_allocations" ADD CONSTRAINT "payment_allocations_charge_id_charges_id_fk" FOREIGN KEY ("charge_id") REFERENCES "app"."charges"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payments" ADD CONSTRAINT "payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payments" ADD CONSTRAINT "payments_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "app"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payments" ADD CONSTRAINT "payments_account_id_financial_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."financial_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."product_variants" ADD CONSTRAINT "product_variants_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "app"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."routes" ADD CONSTRAINT "routes_driver_id_users_id_fk" FOREIGN KEY ("driver_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."stock_count_lines" ADD CONSTRAINT "stock_count_lines_count_id_stock_counts_id_fk" FOREIGN KEY ("count_id") REFERENCES "app"."stock_counts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."stock_count_lines" ADD CONSTRAINT "stock_count_lines_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "app"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."stock_movements" ADD CONSTRAINT "stock_movements_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "app"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."transfers" ADD CONSTRAINT "transfers_from_account_id_financial_accounts_id_fk" FOREIGN KEY ("from_account_id") REFERENCES "app"."financial_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."transfers" ADD CONSTRAINT "transfers_to_account_id_financial_accounts_id_fk" FOREIGN KEY ("to_account_id") REFERENCES "app"."financial_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."users" ADD CONSTRAINT "users_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "app"."roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."variant_price_history" ADD CONSTRAINT "variant_price_history_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "app"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agenda_date_idx" ON "app"."agenda_tasks" USING btree ("scheduled_date");--> statement-breakpoint
CREATE INDEX "agenda_assigned_idx" ON "app"."agenda_tasks" USING btree ("assigned_to");--> statement-breakpoint
CREATE INDEX "agenda_order_idx" ON "app"."agenda_tasks" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "audit_entity_idx" ON "app"."audit_log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "audit_created_idx" ON "app"."audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "cash_movements_account_idx" ON "app"."cash_movements" USING btree ("account_id","occurred_on");--> statement-breakpoint
CREATE INDEX "charges_order_idx" ON "app"."charges" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "charges_order_main_uq" ON "app"."charges" USING btree ("order_id") WHERE kind = 'order' and cancelled_at is null;--> statement-breakpoint
CREATE INDEX "cogs_recognized_idx" ON "app"."cogs_entries" USING btree ("recognized_on");--> statement-breakpoint
CREATE INDEX "consignment_lines_order_idx" ON "app"."consignment_lines" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "consignment_lines_customer_idx" ON "app"."consignment_lines" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "container_movements_customer_idx" ON "app"."container_movements" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "crm_tasks_due_idx" ON "app"."crm_tasks" USING btree ("due_date");--> statement-breakpoint
CREATE INDEX "interactions_customer_idx" ON "app"."customer_interactions" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_prices_active_uq" ON "app"."customer_prices" USING btree ("customer_id","product_id","liters","kind") WHERE valid_to is null;--> statement-breakpoint
CREATE INDEX "customers_document_idx" ON "app"."customers" USING btree ("document");--> statement-breakpoint
CREATE INDEX "customers_phone_idx" ON "app"."customers" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "customers_kind_idx" ON "app"."customers" USING btree ("kind");--> statement-breakpoint
CREATE INDEX "equipment_movements_eq_idx" ON "app"."equipment_movements" USING btree ("equipment_id");--> statement-breakpoint
CREATE INDEX "equipment_reservations_eq_idx" ON "app"."equipment_reservations" USING btree ("equipment_id");--> statement-breakpoint
CREATE INDEX "expenses_due_idx" ON "app"."expenses" USING btree ("due_date");--> statement-breakpoint
CREATE INDEX "login_attempts_key_idx" ON "app"."login_attempts" USING btree ("key","created_at");--> statement-breakpoint
CREATE INDEX "order_equipment_order_idx" ON "app"."order_equipment" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_items_order_idx" ON "app"."order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_services_order_idx" ON "app"."order_services" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "orders_customer_idx" ON "app"."orders" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "orders_date_idx" ON "app"."orders" USING btree ("order_date");--> statement-breakpoint
CREATE INDEX "orders_status_idx" ON "app"."orders" USING btree ("status");--> statement-breakpoint
CREATE INDEX "orders_driver_idx" ON "app"."orders" USING btree ("driver_id");--> statement-breakpoint
CREATE INDEX "allocations_charge_idx" ON "app"."payment_allocations" USING btree ("charge_id");--> statement-breakpoint
CREATE INDEX "allocations_payment_idx" ON "app"."payment_allocations" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "payments_order_idx" ON "app"."payments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "payments_received_idx" ON "app"."payments" USING btree ("received_on");--> statement-breakpoint
CREATE UNIQUE INDEX "variants_product_liters_uq" ON "app"."product_variants" USING btree ("product_id","liters");--> statement-breakpoint
CREATE INDEX "revenue_recognized_idx" ON "app"."revenue_entries" USING btree ("recognized_on");--> statement-breakpoint
CREATE UNIQUE INDEX "routes_date_driver_uq" ON "app"."routes" USING btree ("route_date","driver_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "app"."sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "count_lines_uq" ON "app"."stock_count_lines" USING btree ("count_id","variant_id");--> statement-breakpoint
CREATE INDEX "stock_movements_variant_idx" ON "app"."stock_movements" USING btree ("variant_id","occurred_at");--> statement-breakpoint
CREATE INDEX "stock_movements_order_idx" ON "app"."stock_movements" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_uq" ON "app"."users" USING btree (lower("email"));