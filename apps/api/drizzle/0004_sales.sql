CREATE SCHEMA "sales";
--> statement-breakpoint
CREATE TYPE "sales"."order_status" AS ENUM('completed', 'partially_returned', 'returned');--> statement-breakpoint
CREATE TYPE "sales"."payment_method" AS ENUM('cash', 'card', 'esewa', 'khalti', 'fonepay', 'other');--> statement-breakpoint
CREATE TABLE "sales"."customers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"foot_notes" text,
	"marketing_consent" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales"."exchange_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"variant_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"description" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"discount_minor" bigint NOT NULL,
	"line_total_minor" bigint NOT NULL,
	"vat_minor" bigint NOT NULL,
	CONSTRAINT "exchange_lines_quantity_positive" CHECK ("sales"."exchange_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "sales"."order_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"variant_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"description" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"discount_minor" bigint NOT NULL,
	"line_total_minor" bigint NOT NULL,
	"vat_minor" bigint NOT NULL,
	CONSTRAINT "order_lines_quantity_positive" CHECK ("sales"."order_lines"."quantity" > 0),
	CONSTRAINT "order_lines_amounts_valid" CHECK ("sales"."order_lines"."line_total_minor" >= 0 AND "sales"."order_lines"."discount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sales"."orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"number" text NOT NULL,
	"channel" text DEFAULT 'pos' NOT NULL,
	"location_id" uuid NOT NULL,
	"customer_id" uuid,
	"status" "sales"."order_status" DEFAULT 'completed' NOT NULL,
	"currency" text DEFAULT 'NPR' NOT NULL,
	"subtotal_minor" bigint NOT NULL,
	"discount_minor" bigint NOT NULL,
	"total_minor" bigint NOT NULL,
	"vat_minor" bigint NOT NULL,
	"paid_minor" bigint NOT NULL,
	"change_minor" bigint NOT NULL,
	"note" text,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales"."payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"return_id" uuid,
	"method" "sales"."payment_method" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_amount_nonzero" CHECK ("sales"."payments"."amount_minor" <> 0)
);
--> statement-breakpoint
CREATE TABLE "sales"."return_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"order_line_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"restock" boolean NOT NULL,
	"amount_minor" bigint NOT NULL,
	"vat_minor" bigint NOT NULL,
	CONSTRAINT "return_lines_quantity_positive" CHECK ("sales"."return_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "sales"."returns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"number" text NOT NULL,
	"returned_minor" bigint NOT NULL,
	"returned_vat_minor" bigint NOT NULL,
	"exchange_minor" bigint NOT NULL,
	"exchange_vat_minor" bigint NOT NULL,
	"refund_minor" bigint NOT NULL,
	"reason" text,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "customers_tenant_name_idx" ON "sales"."customers" USING btree ("tenant_id","name");--> statement-breakpoint
CREATE INDEX "customers_tenant_phone_idx" ON "sales"."customers" USING btree ("tenant_id","phone");--> statement-breakpoint
CREATE UNIQUE INDEX "order_lines_order_line_key" ON "sales"."order_lines" USING btree ("tenant_id","order_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_tenant_seq_key" ON "sales"."orders" USING btree ("tenant_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_tenant_number_key" ON "sales"."orders" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_tenant_idempotency_key" ON "sales"."orders" USING btree ("tenant_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "orders_customer_idx" ON "sales"."orders" USING btree ("tenant_id","customer_id");--> statement-breakpoint
CREATE INDEX "payments_order_idx" ON "sales"."payments" USING btree ("tenant_id","order_id");--> statement-breakpoint
CREATE INDEX "return_lines_order_line_idx" ON "sales"."return_lines" USING btree ("tenant_id","order_line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "returns_tenant_seq_key" ON "sales"."returns" USING btree ("tenant_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "returns_tenant_number_key" ON "sales"."returns" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "returns_tenant_idempotency_key" ON "sales"."returns" USING btree ("tenant_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "returns_order_idx" ON "sales"."returns" USING btree ("tenant_id","order_id");