-- Cross-tenant outbox relay (issue #2; adopted from docs/proposals/outbox-relay.sql).
--
-- Outbox rows are under forced row-level security, so the application role sees one tenant at
-- a time. The relay must see every tenant's unpublished events, including events written
-- before a restart. Instead of giving ims_app broader table access, two SECURITY DEFINER
-- functions run as a dedicated NOLOGIN role, ims_relay, which can read outbox rows of all
-- tenants and set published_at, and nothing else. ims_app may only EXECUTE the functions.
--
-- Ordering: claim_outbox_batch takes a transaction-level advisory lock, so only one relay
-- publishes at a time and events go out in seq order (and therefore in order per aggregate).
-- The row locks and the advisory lock are released when the caller's transaction ends, so
-- the relay claims, publishes and marks published inside one transaction.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ims_relay') THEN
    CREATE ROLE ims_relay NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;
--> statement-breakpoint
-- The migration role must be able to hand function ownership to ims_relay.
GRANT ims_relay TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA platform TO ims_relay;
--> statement-breakpoint
GRANT SELECT ON platform.outbox_events TO ims_relay;
--> statement-breakpoint
GRANT UPDATE (published_at) ON platform.outbox_events TO ims_relay;
--> statement-breakpoint
CREATE POLICY relay_read ON platform.outbox_events
  FOR SELECT TO ims_relay USING (true);
--> statement-breakpoint
CREATE POLICY relay_mark_published ON platform.outbox_events
  FOR UPDATE TO ims_relay USING (published_at IS NULL) WITH CHECK (published_at IS NOT NULL);
--> statement-breakpoint
CREATE FUNCTION platform.claim_outbox_batch(p_limit integer)
  RETURNS TABLE (
    id uuid,
    tenant_id uuid,
    seq bigint,
    topic text,
    aggregate_type text,
    aggregate_id text,
    payload jsonb,
    created_at timestamptz
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
  AS $$
BEGIN
  -- One relay at a time keeps events in order; others get an empty batch and retry later.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('ims:outbox-relay', 0)) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT o.id, o.tenant_id, o.seq, o.topic, o.aggregate_type, o.aggregate_id, o.payload, o.created_at
    FROM platform.outbox_events o
    WHERE o.published_at IS NULL
    ORDER BY o.seq
    LIMIT least(greatest(coalesce(p_limit, 100), 1), 1000)
    FOR UPDATE OF o SKIP LOCKED;
END
$$;
--> statement-breakpoint
CREATE FUNCTION platform.mark_outbox_published(p_ids uuid[]) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
  AS $$
DECLARE
  n integer;
BEGIN
  UPDATE platform.outbox_events o
    SET published_at = now()
    WHERE o.id = ANY (p_ids) AND o.published_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;
--> statement-breakpoint
-- A new owner needs CREATE on the schema at the moment ownership changes; revoked right after.
GRANT CREATE ON SCHEMA platform TO ims_relay;
--> statement-breakpoint
ALTER FUNCTION platform.claim_outbox_batch(integer) OWNER TO ims_relay;
--> statement-breakpoint
ALTER FUNCTION platform.mark_outbox_published(uuid[]) OWNER TO ims_relay;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA platform FROM ims_relay;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.claim_outbox_batch(integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.mark_outbox_published(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.claim_outbox_batch(integer) TO ims_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.mark_outbox_published(uuid[]) TO ims_app;
