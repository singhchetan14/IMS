CREATE SCHEMA "replenishment";
--> statement-breakpoint
CREATE TABLE "replenishment"."rules" (
	"tenant_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"min" integer NOT NULL,
	"max" integer NOT NULL,
	"reorder_point" integer NOT NULL,
	"preferred_supplier_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rules_tenant_id_variant_id_location_id_pk" PRIMARY KEY("tenant_id","variant_id","location_id"),
	CONSTRAINT "rules_values_valid" CHECK ("replenishment"."rules"."min" >= 0 AND "replenishment"."rules"."max" >= "replenishment"."rules"."min" AND "replenishment"."rules"."reorder_point" >= 0 AND "replenishment"."rules"."reorder_point" <= "replenishment"."rules"."max")
);
--> statement-breakpoint
CREATE TABLE "replenishment"."settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"default_reorder_point" integer NOT NULL,
	"default_max" integer NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settings_values_valid" CHECK ("replenishment"."settings"."default_reorder_point" >= 0 AND "replenishment"."settings"."default_max" >= "replenishment"."settings"."default_reorder_point")
);
--> statement-breakpoint
CREATE INDEX "rules_location_idx" ON "replenishment"."rules" USING btree ("tenant_id","location_id");--> statement-breakpoint
CREATE INDEX "orders_created_idx" ON "sales"."orders" USING btree ("tenant_id","created_at");