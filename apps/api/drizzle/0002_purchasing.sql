CREATE SCHEMA "purchasing";
--> statement-breakpoint
CREATE TYPE "purchasing"."purchase_order_status" AS ENUM('draft', 'ordered', 'partially_received', 'received', 'cancelled');--> statement-breakpoint
CREATE TABLE "purchasing"."purchase_order_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"variant_id" uuid NOT NULL,
	"quantity_ordered" integer NOT NULL,
	"quantity_received" integer DEFAULT 0 NOT NULL,
	"unit_cost_minor" bigint NOT NULL,
	"vat_minor" bigint NOT NULL,
	CONSTRAINT "purchase_order_lines_quantity_positive" CHECK ("purchasing"."purchase_order_lines"."quantity_ordered" > 0),
	CONSTRAINT "purchase_order_lines_received_valid" CHECK ("purchasing"."purchase_order_lines"."quantity_received" >= 0 AND "purchasing"."purchase_order_lines"."quantity_received" <= "purchasing"."purchase_order_lines"."quantity_ordered")
);
--> statement-breakpoint
CREATE TABLE "purchasing"."purchase_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"number" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"status" "purchasing"."purchase_order_status" DEFAULT 'draft' NOT NULL,
	"expected_date" date,
	"notes" text,
	"currency" text DEFAULT 'NPR' NOT NULL,
	"subtotal_minor" bigint NOT NULL,
	"vat_minor" bigint NOT NULL,
	"total_minor" bigint NOT NULL,
	"created_by" uuid NOT NULL,
	"ordered_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchasing"."receipt_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"order_line_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"movement_id" uuid NOT NULL,
	CONSTRAINT "receipt_lines_quantity_positive" CHECK ("purchasing"."receipt_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "purchasing"."receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"note" text,
	"received_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchasing"."suppliers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"contact_name" text,
	"phone" text,
	"email" text,
	"address" text,
	"pan_number" text,
	"lead_time_days" integer DEFAULT 7 NOT NULL,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_lines_order_line_key" ON "purchasing"."purchase_order_lines" USING btree ("tenant_id","order_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_lines_order_variant_key" ON "purchasing"."purchase_order_lines" USING btree ("tenant_id","order_id","variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_orders_tenant_seq_key" ON "purchasing"."purchase_orders" USING btree ("tenant_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_orders_tenant_number_key" ON "purchasing"."purchase_orders" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE INDEX "purchase_orders_supplier_idx" ON "purchasing"."purchase_orders" USING btree ("tenant_id","supplier_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_status_idx" ON "purchasing"."purchase_orders" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "receipt_lines_receipt_idx" ON "purchasing"."receipt_lines" USING btree ("tenant_id","receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receipts_tenant_idempotency_key" ON "purchasing"."receipts" USING btree ("tenant_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "receipts_order_idx" ON "purchasing"."receipts" USING btree ("tenant_id","order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_tenant_code_key" ON "purchasing"."suppliers" USING btree ("tenant_id","code");