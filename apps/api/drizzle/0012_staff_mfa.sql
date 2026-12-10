CREATE TABLE "identity"."mfa_recovery_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity"."user_security" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"session_version" integer DEFAULT 0 NOT NULL,
	"totp_secret_enc" text,
	"totp_pending_enc" text,
	"totp_enabled_at" timestamp with time zone,
	"totp_last_step" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_security_tenant_id_user_id_pk" PRIMARY KEY("tenant_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "identity"."mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "identity"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_security" ADD CONSTRAINT "user_security_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "identity"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_security" ADD CONSTRAINT "user_security_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mfa_recovery_codes_user_idx" ON "identity"."mfa_recovery_codes" USING btree ("tenant_id","user_id");--> statement-breakpoint
-- Security for the new identity tables (same rules as 0001_security.sql).
ALTER TABLE identity.user_security ADD CONSTRAINT user_security_user_same_tenant_fk
  FOREIGN KEY (tenant_id, user_id) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE identity.mfa_recovery_codes ADD CONSTRAINT mfa_recovery_codes_user_same_tenant_fk
  FOREIGN KEY (tenant_id, user_id) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE identity.user_security ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE identity.user_security FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON identity.user_security
  USING (tenant_id = identity.current_tenant_id())
  WITH CHECK (tenant_id = identity.current_tenant_id());
--> statement-breakpoint
ALTER TABLE identity.mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE identity.mfa_recovery_codes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON identity.mfa_recovery_codes
  USING (tenant_id = identity.current_tenant_id())
  WITH CHECK (tenant_id = identity.current_tenant_id());
--> statement-breakpoint
-- No DELETE: recovery codes are marked used, never removed.
GRANT SELECT, INSERT, UPDATE ON identity.user_security TO ims_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON identity.mfa_recovery_codes TO ims_app;
--> statement-breakpoint
GRANT UPDATE (used_at) ON identity.mfa_recovery_codes TO ims_app;
