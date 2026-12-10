-- Security layer for the inventory core (hand-written, see docs/adr/0003-tenant-isolation-rls.md).
--
-- 1. The application connects as ims_app: not the table owner, no BYPASSRLS.
-- 2. Every tenant-owned table has row-level security keyed on app.tenant_id, set per transaction.
-- 3. The stock ledger and the audit log are append-only, enforced by triggers and grants.
-- 4. Cross-table references must stay inside one tenant (composite foreign keys).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ims_app') THEN
    CREATE ROLE ims_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;
--> statement-breakpoint

CREATE FUNCTION identity.current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint

-- Sign-in happens before the tenant is known. This function reveals only the id of an active
-- tenant for an exact slug, and nothing else, so the app role needs no read access to all tenants.
CREATE FUNCTION identity.tenant_id_by_slug(p_slug text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  AS $$ SELECT id FROM identity.tenants WHERE slug = p_slug AND status = 'active' $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION identity.tenant_id_by_slug(text) FROM PUBLIC;
--> statement-breakpoint

CREATE FUNCTION platform.reject_change() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint

CREATE TRIGGER stock_movements_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON inventory.stock_movements
  FOR EACH STATEMENT EXECUTE FUNCTION platform.reject_change();
--> statement-breakpoint
CREATE TRIGGER audit_events_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON audit.events
  FOR EACH STATEMENT EXECUTE FUNCTION platform.reject_change();
--> statement-breakpoint

-- Composite keys so a row can only reference rows of its own tenant.
ALTER TABLE catalog.styles ADD CONSTRAINT styles_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE catalog.variants ADD CONSTRAINT variants_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE inventory.locations ADD CONSTRAINT locations_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE identity.users ADD CONSTRAINT users_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE catalog.variants ADD CONSTRAINT variants_style_same_tenant_fk
  FOREIGN KEY (tenant_id, style_id) REFERENCES catalog.styles (tenant_id, id);
--> statement-breakpoint
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_variant_same_tenant_fk
  FOREIGN KEY (tenant_id, variant_id) REFERENCES catalog.variants (tenant_id, id);
--> statement-breakpoint
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_location_same_tenant_fk
  FOREIGN KEY (tenant_id, location_id) REFERENCES inventory.locations (tenant_id, id);
--> statement-breakpoint
ALTER TABLE inventory.stock_balances ADD CONSTRAINT stock_balances_variant_same_tenant_fk
  FOREIGN KEY (tenant_id, variant_id) REFERENCES catalog.variants (tenant_id, id);
--> statement-breakpoint
ALTER TABLE inventory.stock_balances ADD CONSTRAINT stock_balances_location_same_tenant_fk
  FOREIGN KEY (tenant_id, location_id) REFERENCES inventory.locations (tenant_id, id);
--> statement-breakpoint
ALTER TABLE identity.refresh_tokens ADD CONSTRAINT refresh_tokens_user_same_tenant_fk
  FOREIGN KEY (tenant_id, user_id) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint

-- Row-level security on every tenant-owned table (FORCE so even the owner is filtered).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'identity.users', 'identity.refresh_tokens',
    'catalog.styles', 'catalog.variants',
    'inventory.locations', 'inventory.stock_movements', 'inventory.stock_balances',
    'audit.events', 'platform.outbox_events'
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s USING (tenant_id = identity.current_tenant_id()) '
      'WITH CHECK (tenant_id = identity.current_tenant_id())', t);
  END LOOP;
END
$$;
--> statement-breakpoint
ALTER TABLE identity.tenants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE identity.tenants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON identity.tenants
  USING (id = identity.current_tenant_id()) WITH CHECK (id = identity.current_tenant_id());
--> statement-breakpoint

-- Least-privilege grants for the application role.
GRANT USAGE ON SCHEMA identity, catalog, inventory, audit, platform TO ims_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION identity.current_tenant_id() TO ims_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION identity.tenant_id_by_slug(text) TO ims_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON identity.tenants, identity.users, identity.refresh_tokens,
  catalog.styles, catalog.variants, inventory.locations, inventory.stock_balances TO ims_app;
--> statement-breakpoint
-- Ledger, audit log and outbox: insert and read only. The outbox relay may mark rows published.
GRANT SELECT, INSERT ON inventory.stock_movements, audit.events, platform.outbox_events TO ims_app;
--> statement-breakpoint
GRANT UPDATE (published_at) ON platform.outbox_events TO ims_app;
--> statement-breakpoint
GRANT USAGE ON ALL SEQUENCES IN SCHEMA inventory, platform TO ims_app;
