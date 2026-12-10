CREATE SCHEMA "counts";
--> statement-breakpoint
CREATE SCHEMA "transfers";
--> statement-breakpoint
CREATE TYPE "counts"."count_scope" AS ENUM('all', 'category', 'variants');--> statement-breakpoint
CREATE TYPE "counts"."count_status" AS ENUM('draft', 'counting', 'review', 'posted', 'cancelled');--> statement-breakpoint
CREATE TYPE "transfers"."transfer_status" AS ENUM('requested', 'approved', 'in_transit', 'received', 'cancelled');--> statement-breakpoint
CREATE TABLE "counts"."stock_count_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"count_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"in_scope" boolean DEFAULT true NOT NULL,
	"counted_quantity" integer,
	"expected_at_count" integer,
	"counted_by" uuid,
	"counted_at" timestamp with time zone,
	"posted_variance" integer,
	"movement_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "counts"."stock_counts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"number" text NOT NULL,
	"location_id" uuid NOT NULL,
	"scope" "counts"."count_scope" NOT NULL,
	"category" text,
	"blind" boolean DEFAULT true NOT NULL,
	"status" "counts"."count_status" DEFAULT 'draft' NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL,
	"started_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"posted_at" timestamp with time zone,
	"posted_by" uuid,
	"post_idempotency_key" text,
	"post_request_hash" text,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transfers"."stock_transfer_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"quantity_requested" integer NOT NULL,
	"quantity_shipped" integer DEFAULT 0 NOT NULL,
	"quantity_received" integer DEFAULT 0 NOT NULL,
	"quantity_short" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transfers"."stock_transfers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"number" text NOT NULL,
	"from_location_id" uuid NOT NULL,
	"to_location_id" uuid NOT NULL,
	"transit_location_id" uuid,
	"status" "transfers"."transfer_status" DEFAULT 'requested' NOT NULL,
	"note" text,
	"requested_by" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"shipped_by" uuid,
	"shipped_at" timestamp with time zone,
	"ship_idempotency_key" text,
	"ship_request_hash" text,
	"received_by" uuid,
	"received_at" timestamp with time zone,
	"receive_idempotency_key" text,
	"receive_request_hash" text,
	"receive_note" text,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "stock_count_lines_count_variant_key" ON "counts"."stock_count_lines" USING btree ("tenant_id","count_id","variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_counts_tenant_seq_key" ON "counts"."stock_counts" USING btree ("tenant_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_counts_tenant_number_key" ON "counts"."stock_counts" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE INDEX "stock_counts_location_idx" ON "counts"."stock_counts" USING btree ("tenant_id","location_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfer_lines_transfer_variant_key" ON "transfers"."stock_transfer_lines" USING btree ("tenant_id","transfer_id","variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfers_tenant_seq_key" ON "transfers"."stock_transfers" USING btree ("tenant_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfers_tenant_number_key" ON "transfers"."stock_transfers" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE INDEX "stock_transfers_status_idx" ON "transfers"."stock_transfers" USING btree ("tenant_id","status");