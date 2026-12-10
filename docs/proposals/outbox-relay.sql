-- PROPOSAL (not yet a migration): a dedicated role for a cross-tenant outbox relay.
--
-- Why: every outbox row is under row-level security, so the ims_app role only sees one
-- tenant's events at a time. Today the relay (OutboxRelay) publishes events for the
-- tenants this process has written to recently; events written before a restart wait until
-- that tenant writes again. A relay that can claim events for all tenants needs its own
-- least-privileged role. It gets no access to any other table.
--
-- To adopt: copy into a new custom migration (pnpm db:generate --custom --name outbox_relay),
-- have the migrate step set the password from RELAY_DATABASE_PASSWORD, and give OutboxRelay
-- a second pool on RELAY_DATABASE_URL that claims across tenants:
--   select ... from platform.outbox_events where published_at is null
--   order by seq limit $1 for update skip locked

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ims_relay') THEN
    CREATE ROLE ims_relay NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA platform TO ims_relay;
GRANT SELECT ON platform.outbox_events TO ims_relay;
GRANT UPDATE (published_at) ON platform.outbox_events TO ims_relay;

-- Row-level security stays on; these policies apply to the relay role only.
CREATE POLICY relay_read ON platform.outbox_events
  FOR SELECT TO ims_relay USING (true);
CREATE POLICY relay_mark_published ON platform.outbox_events
  FOR UPDATE TO ims_relay USING (published_at IS NULL) WITH CHECK (published_at IS NOT NULL);
