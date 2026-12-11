CREATE TABLE "identity"."email_verification_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "counts"."count_scans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"count_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"variant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "identity"."users" ADD COLUMN "email_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "identity"."email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "identity"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "email_verification_tokens_hash_key" ON "identity"."email_verification_tokens" USING btree ("tenant_id","token_hash");--> statement-breakpoint
CREATE INDEX "email_verification_tokens_user_idx" ON "identity"."email_verification_tokens" USING btree ("tenant_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "count_scans_key" ON "counts"."count_scans" USING btree ("tenant_id","count_id","idempotency_key");--> statement-breakpoint
-- Hand-written security layer (same rules as 0001_security.sql).
--
-- 1. Audit anchoring (SEC-15, #29). The anchor job must read the head (latest seq and hash) of
--    every tenant's audit chain, but the application role sees one tenant at a time under
--    forced row-level security. audit.chain_heads() runs as a dedicated NOLOGIN role,
--    ims_auditor, that may read audit.events and nothing else, and returns only tenant id,
--    seq and hash. ims_app may only EXECUTE it. The caller takes the anchoring advisory lock.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ims_auditor') THEN
    CREATE ROLE ims_auditor NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;
--> statement-breakpoint
GRANT ims_auditor TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA audit TO ims_auditor;
--> statement-breakpoint
GRANT SELECT ON audit.events TO ims_auditor;
--> statement-breakpoint
CREATE POLICY auditor_read ON audit.events FOR SELECT TO ims_auditor USING (true);
--> statement-breakpoint
CREATE FUNCTION audit.chain_heads()
  RETURNS TABLE (tenant_id uuid, seq bigint, hash text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  AS $$
    SELECT DISTINCT ON (e.tenant_id) e.tenant_id, e.seq, e.hash
    FROM audit.events e
    ORDER BY e.tenant_id, e.seq DESC
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA audit TO ims_auditor;
--> statement-breakpoint
ALTER FUNCTION audit.chain_heads() OWNER TO ims_auditor;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA audit FROM ims_auditor;
--> statement-breakpoint
REVOKE ALL ON FUNCTION audit.chain_heads() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION audit.chain_heads() TO ims_app;
--> statement-breakpoint
-- 2. Count lines point at their stock movement within the same tenant (SEC-12, #30).
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE counts.stock_count_lines DROP CONSTRAINT stock_count_lines_movement_fk;
--> statement-breakpoint
ALTER TABLE counts.stock_count_lines ADD CONSTRAINT stock_count_lines_movement_same_tenant_fk
  FOREIGN KEY (tenant_id, movement_id) REFERENCES inventory.stock_movements (tenant_id, id);
--> statement-breakpoint
-- 3. Idempotent count scans (SEC-16, #30).
ALTER TABLE counts.count_scans ADD CONSTRAINT count_scans_count_same_tenant_fk
  FOREIGN KEY (tenant_id, count_id) REFERENCES counts.stock_counts (tenant_id, id);
--> statement-breakpoint
ALTER TABLE counts.count_scans ADD CONSTRAINT count_scans_variant_same_tenant_fk
  FOREIGN KEY (tenant_id, variant_id) REFERENCES catalog.variants (tenant_id, id);
--> statement-breakpoint
ALTER TABLE counts.count_scans ADD CONSTRAINT count_scans_tenant_fk
  FOREIGN KEY (tenant_id) REFERENCES identity.tenants (id);
--> statement-breakpoint
ALTER TABLE counts.count_scans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE counts.count_scans FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON counts.count_scans
  USING (tenant_id = identity.current_tenant_id())
  WITH CHECK (tenant_id = identity.current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT ON counts.count_scans TO ims_app;
--> statement-breakpoint
-- 4. Email verification (SEC-11, #28). Everyone who exists today counts as verified, so turning
--    EMAIL_VERIFICATION on later never locks out a working shop.
UPDATE identity.users SET email_verified_at = created_at WHERE email_verified_at IS NULL;
--> statement-breakpoint
ALTER TABLE identity.email_verification_tokens ADD CONSTRAINT email_verification_tokens_user_same_tenant_fk
  FOREIGN KEY (tenant_id, user_id) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE identity.email_verification_tokens ADD CONSTRAINT email_verification_tokens_expiry_valid
  CHECK (expires_at > created_at);
--> statement-breakpoint
ALTER TABLE identity.email_verification_tokens ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE identity.email_verification_tokens FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON identity.email_verification_tokens
  USING (tenant_id = identity.current_tenant_id())
  WITH CHECK (tenant_id = identity.current_tenant_id());
--> statement-breakpoint
-- No DELETE: tokens are marked used, never removed.
GRANT SELECT, INSERT ON identity.email_verification_tokens TO ims_app;
--> statement-breakpoint
GRANT UPDATE (used_at) ON identity.email_verification_tokens TO ims_app;
