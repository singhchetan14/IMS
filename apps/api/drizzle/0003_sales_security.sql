-- Security layer for the sales module (hand-written, same rules as 0001_security.sql):
-- RLS on every table, same-tenant composite foreign keys, least-privilege grants (no DELETE).

ALTER TABLE sales.customers ADD CONSTRAINT customers_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.orders ADD CONSTRAINT orders_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.order_lines ADD CONSTRAINT order_lines_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.returns ADD CONSTRAINT returns_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.orders ADD CONSTRAINT orders_location_same_tenant_fk
  FOREIGN KEY (tenant_id, location_id) REFERENCES inventory.locations (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.orders ADD CONSTRAINT orders_customer_same_tenant_fk
  FOREIGN KEY (tenant_id, customer_id) REFERENCES sales.customers (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.orders ADD CONSTRAINT orders_created_by_same_tenant_fk
  FOREIGN KEY (tenant_id, created_by) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.order_lines ADD CONSTRAINT order_lines_order_same_tenant_fk
  FOREIGN KEY (tenant_id, order_id) REFERENCES sales.orders (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.order_lines ADD CONSTRAINT order_lines_variant_same_tenant_fk
  FOREIGN KEY (tenant_id, variant_id) REFERENCES catalog.variants (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.returns ADD CONSTRAINT returns_order_same_tenant_fk
  FOREIGN KEY (tenant_id, order_id) REFERENCES sales.orders (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.returns ADD CONSTRAINT returns_created_by_same_tenant_fk
  FOREIGN KEY (tenant_id, created_by) REFERENCES identity.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.return_lines ADD CONSTRAINT return_lines_return_same_tenant_fk
  FOREIGN KEY (tenant_id, return_id) REFERENCES sales.returns (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.return_lines ADD CONSTRAINT return_lines_order_line_same_tenant_fk
  FOREIGN KEY (tenant_id, order_line_id) REFERENCES sales.order_lines (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.exchange_lines ADD CONSTRAINT exchange_lines_return_same_tenant_fk
  FOREIGN KEY (tenant_id, return_id) REFERENCES sales.returns (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.exchange_lines ADD CONSTRAINT exchange_lines_variant_same_tenant_fk
  FOREIGN KEY (tenant_id, variant_id) REFERENCES catalog.variants (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.payments ADD CONSTRAINT payments_order_same_tenant_fk
  FOREIGN KEY (tenant_id, order_id) REFERENCES sales.orders (tenant_id, id);
--> statement-breakpoint
ALTER TABLE sales.payments ADD CONSTRAINT payments_return_same_tenant_fk
  FOREIGN KEY (tenant_id, return_id) REFERENCES sales.returns (tenant_id, id);
--> statement-breakpoint

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'sales.customers', 'sales.orders', 'sales.order_lines', 'sales.returns',
    'sales.return_lines', 'sales.exchange_lines', 'sales.payments'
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

GRANT USAGE ON SCHEMA sales TO ims_app;
--> statement-breakpoint
-- Customers can be edited. Sales documents are insert-only, except an order's status.
GRANT SELECT, INSERT, UPDATE ON sales.customers TO ims_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON sales.orders, sales.order_lines, sales.returns, sales.return_lines,
  sales.exchange_lines, sales.payments TO ims_app;
--> statement-breakpoint
GRANT UPDATE (status) ON sales.orders TO ims_app;
