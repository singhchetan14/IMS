-- Security layer for the purchasing module (hand-written; same rules as 0001_security.sql).
-- Row-level security per tenant, same-tenant composite foreign keys, least-privilege grants.

ALTER TABLE purchasing.suppliers ADD CONSTRAINT suppliers_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.purchase_orders ADD CONSTRAINT purchase_orders_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.purchase_order_lines ADD CONSTRAINT purchase_order_lines_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.receipts ADD CONSTRAINT receipts_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.purchase_orders ADD CONSTRAINT purchase_orders_supplier_same_tenant_fk
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES purchasing.suppliers (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.purchase_orders ADD CONSTRAINT purchase_orders_location_same_tenant_fk
  FOREIGN KEY (tenant_id, location_id) REFERENCES inventory.locations (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.purchase_orders ADD CONSTRAINT purchase_orders_created_by_same_tenant_fk
  FOREIGN KEY (tenant_id, created_by) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.purchase_order_lines ADD CONSTRAINT purchase_order_lines_order_same_tenant_fk
  FOREIGN KEY (tenant_id, order_id) REFERENCES purchasing.purchase_orders (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.purchase_order_lines ADD CONSTRAINT purchase_order_lines_variant_same_tenant_fk
  FOREIGN KEY (tenant_id, variant_id) REFERENCES catalog.variants (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.receipts ADD CONSTRAINT receipts_order_same_tenant_fk
  FOREIGN KEY (tenant_id, order_id) REFERENCES purchasing.purchase_orders (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.receipts ADD CONSTRAINT receipts_received_by_same_tenant_fk
  FOREIGN KEY (tenant_id, received_by) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.receipt_lines ADD CONSTRAINT receipt_lines_receipt_same_tenant_fk
  FOREIGN KEY (tenant_id, receipt_id) REFERENCES purchasing.receipts (tenant_id, id);
--> statement-breakpoint
ALTER TABLE purchasing.receipt_lines ADD CONSTRAINT receipt_lines_order_line_same_tenant_fk
  FOREIGN KEY (tenant_id, order_line_id) REFERENCES purchasing.purchase_order_lines (tenant_id, id);
--> statement-breakpoint

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'purchasing.suppliers', 'purchasing.purchase_orders', 'purchasing.purchase_order_lines',
    'purchasing.receipts', 'purchasing.receipt_lines'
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

GRANT USAGE ON SCHEMA purchasing TO ims_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON purchasing.suppliers, purchasing.purchase_orders,
  purchasing.purchase_order_lines TO ims_app;
--> statement-breakpoint
-- Receipts are records of what arrived: insert and read only.
GRANT SELECT, INSERT ON purchasing.receipts, purchasing.receipt_lines TO ims_app;
