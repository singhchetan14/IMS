-- Security layer for the replenishment module (hand-written, same rules as 0001_security.sql).
-- Rules are switched off (active = false), never deleted, so ims_app gets no DELETE.

ALTER TABLE replenishment.rules ADD CONSTRAINT rules_variant_same_tenant_fk
  FOREIGN KEY (tenant_id, variant_id) REFERENCES catalog.variants (tenant_id, id);
--> statement-breakpoint
ALTER TABLE replenishment.rules ADD CONSTRAINT rules_location_same_tenant_fk
  FOREIGN KEY (tenant_id, location_id) REFERENCES inventory.locations (tenant_id, id);
--> statement-breakpoint
ALTER TABLE replenishment.rules ADD CONSTRAINT rules_supplier_same_tenant_fk
  FOREIGN KEY (tenant_id, preferred_supplier_id) REFERENCES purchasing.suppliers (tenant_id, id);
--> statement-breakpoint
ALTER TABLE replenishment.rules ADD CONSTRAINT rules_updated_by_same_tenant_fk
  FOREIGN KEY (tenant_id, updated_by) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE replenishment.settings ADD CONSTRAINT settings_tenant_fk
  FOREIGN KEY (tenant_id) REFERENCES identity.tenants (id);
--> statement-breakpoint
ALTER TABLE replenishment.settings ADD CONSTRAINT settings_updated_by_same_tenant_fk
  FOREIGN KEY (tenant_id, updated_by) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['replenishment.rules', 'replenishment.settings'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s USING (tenant_id = identity.current_tenant_id()) '
      'WITH CHECK (tenant_id = identity.current_tenant_id())', t);
  END LOOP;
END
$$;
--> statement-breakpoint

GRANT USAGE ON SCHEMA replenishment TO ims_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON replenishment.rules, replenishment.settings TO ims_app;
