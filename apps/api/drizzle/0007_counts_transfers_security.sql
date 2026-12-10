-- Security layer for stock counts and transfers (hand-written; same rules as 0001_security.sql).
-- Row-level security per tenant, same-tenant composite foreign keys, least-privilege grants.

ALTER TABLE counts.stock_counts ADD CONSTRAINT stock_counts_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE counts.stock_counts ADD CONSTRAINT stock_counts_location_same_tenant_fk
  FOREIGN KEY (tenant_id, location_id) REFERENCES inventory.locations (tenant_id, id);
--> statement-breakpoint
ALTER TABLE counts.stock_counts ADD CONSTRAINT stock_counts_created_by_same_tenant_fk
  FOREIGN KEY (tenant_id, created_by) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE counts.stock_counts ADD CONSTRAINT stock_counts_posted_by_same_tenant_fk
  FOREIGN KEY (tenant_id, posted_by) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE counts.stock_count_lines ADD CONSTRAINT stock_count_lines_count_same_tenant_fk
  FOREIGN KEY (tenant_id, count_id) REFERENCES counts.stock_counts (tenant_id, id);
--> statement-breakpoint
ALTER TABLE counts.stock_count_lines ADD CONSTRAINT stock_count_lines_variant_same_tenant_fk
  FOREIGN KEY (tenant_id, variant_id) REFERENCES catalog.variants (tenant_id, id);
--> statement-breakpoint
ALTER TABLE counts.stock_count_lines ADD CONSTRAINT stock_count_lines_counted_by_same_tenant_fk
  FOREIGN KEY (tenant_id, counted_by) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE counts.stock_count_lines ADD CONSTRAINT stock_count_lines_movement_fk
  FOREIGN KEY (movement_id) REFERENCES inventory.stock_movements (id);
--> statement-breakpoint

ALTER TABLE transfers.stock_transfers ADD CONSTRAINT stock_transfers_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE transfers.stock_transfers ADD CONSTRAINT stock_transfers_from_same_tenant_fk
  FOREIGN KEY (tenant_id, from_location_id) REFERENCES inventory.locations (tenant_id, id);
--> statement-breakpoint
ALTER TABLE transfers.stock_transfers ADD CONSTRAINT stock_transfers_to_same_tenant_fk
  FOREIGN KEY (tenant_id, to_location_id) REFERENCES inventory.locations (tenant_id, id);
--> statement-breakpoint
ALTER TABLE transfers.stock_transfers ADD CONSTRAINT stock_transfers_transit_same_tenant_fk
  FOREIGN KEY (tenant_id, transit_location_id) REFERENCES inventory.locations (tenant_id, id);
--> statement-breakpoint
ALTER TABLE transfers.stock_transfers ADD CONSTRAINT stock_transfers_requested_by_same_tenant_fk
  FOREIGN KEY (tenant_id, requested_by) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE transfers.stock_transfers ADD CONSTRAINT stock_transfers_distinct_locations
  CHECK (from_location_id <> to_location_id);
--> statement-breakpoint
ALTER TABLE transfers.stock_transfer_lines ADD CONSTRAINT stock_transfer_lines_transfer_same_tenant_fk
  FOREIGN KEY (tenant_id, transfer_id) REFERENCES transfers.stock_transfers (tenant_id, id);
--> statement-breakpoint
ALTER TABLE transfers.stock_transfer_lines ADD CONSTRAINT stock_transfer_lines_variant_same_tenant_fk
  FOREIGN KEY (tenant_id, variant_id) REFERENCES catalog.variants (tenant_id, id);
--> statement-breakpoint
ALTER TABLE transfers.stock_transfer_lines ADD CONSTRAINT stock_transfer_lines_quantities_valid
  CHECK (quantity_requested > 0 AND quantity_shipped >= 0 AND quantity_received >= 0
         AND quantity_short >= 0 AND quantity_received + quantity_short <= quantity_shipped
         AND quantity_shipped <= quantity_requested);
--> statement-breakpoint

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'counts.stock_counts', 'counts.stock_count_lines',
    'transfers.stock_transfers', 'transfers.stock_transfer_lines'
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

GRANT USAGE ON SCHEMA counts, transfers TO ims_app;
--> statement-breakpoint
-- Counts and transfers are documents with a life cycle: read, create and update, never delete.
GRANT SELECT, INSERT, UPDATE ON counts.stock_counts, counts.stock_count_lines,
  transfers.stock_transfers, transfers.stock_transfer_lines TO ims_app;
