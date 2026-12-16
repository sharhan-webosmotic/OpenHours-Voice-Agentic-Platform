-- The change history (D-041): every INSERT, UPDATE and DELETE on the application's tables,
-- with the values before and after, who made it, when, from which address and which client.
--
-- WRITTEN BY THE DATABASE, NOT BY THE SERVICES. A trigger on every table records the change,
-- so nothing can skip it: a dashboard edit, a voice agent booking, a background job, a script
-- run by hand and a direct edit in psql are all recorded the same way. The services already
-- write `audit_logs` (who did what, field NAMES only); this is the other half, the values.
--
-- ITS OWN SCHEMA, `history`, NOT `public`. It holds patient values, so the API must not be
-- able to read it, change it or delete it: app_user has no privilege on the schema at all.
-- Rows are written only by `history.record_change()`, which runs as the owner (SECURITY
-- DEFINER). Being outside `public` also keeps it out of every tenant-table loop and check,
-- which would otherwise treat it as a clinic table each clinic may read and write. Read it as
-- the owner, from psql; a super admin screen will read it through a narrow path of its own.
--
-- WHO MADE THE CHANGE comes from `app.actor`, a transaction-local setting the API sets beside
-- the tenant scope (src/db/tenant-client.ts): the kind of actor, user, role, device, request
-- id, IP address and user agent. With no setting (a job without a request, or psql) the change
-- is recorded as SYSTEM, and `database_user` says which database login made it.
--
-- NEVER COPIED: a column whose name ends in `_hash` (passwords, tokens, the Sarvam secrets,
-- pairing codes) is recorded as "<hidden>", so a change to it is still visible but its value
-- is not. NOT A CHANGE: an update that touches only `updated_at` or `last_seen_at` (a phone
-- checking in) is not recorded.
--
-- TABLES LEFT OUT, each for a reason:
--   audit_logs             already an append-only record of its own
--   refresh_tokens         rotated on every token refresh; sign-ins are in audit_logs
--   webhook_events         Sarvam's raw payloads, stored once as they arrived
--   call_transcript_turns  the transcript, written once; copying it would duplicate it
--   _prisma_migrations, _openhours_sql_migrations   not application data
--
-- Idempotent. `apply.ts` also calls `history.attach_change_triggers()` on every run, so a
-- table added by a later migration gets its trigger at the next deploy with nothing to
-- remember; tests/data-change-history.test.ts fails if any table is without one.

-- ─── 1. The schema, closed to the API ───────────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS history;
REVOKE ALL ON SCHEMA history FROM PUBLIC;
REVOKE ALL ON SCHEMA history FROM app_user;

-- ─── 2. The table ───────────────────────────────────────────────────────────────
-- No foreign keys, deliberately: the history of a deleted row, user or clinic must survive
-- it, and a cascade would erase exactly the record an investigation needs.
CREATE TABLE IF NOT EXISTS history.data_changes (
  id               bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  changed_at       timestamptz NOT NULL DEFAULT now(),
  -- Groups the changes one request made together.
  transaction_id   bigint      NOT NULL DEFAULT txid_current(),
  organisation_id  uuid,
  table_name       text        NOT NULL,
  row_id           text,
  operation        text        NOT NULL,
  -- For an UPDATE, the columns that changed. Empty for INSERT and DELETE, which keep the row.
  changed_fields   text[]      NOT NULL DEFAULT '{}',
  old_values       jsonb,
  new_values       jsonb,
  actor_kind       text        NOT NULL,
  actor_user_id    uuid,
  actor_role       text,
  actor_device_id  uuid,
  request_id       uuid,
  ip_address       inet,
  user_agent       text,
  -- The database login, so a change made directly in psql is told apart from the API's.
  database_user    text        NOT NULL DEFAULT session_user,
  CONSTRAINT data_changes_operation_check CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
  CONSTRAINT data_changes_actor_kind_check
    CHECK (actor_kind IN ('USER', 'DEVICE', 'VOICE_AGENT', 'SYSTEM'))
);

CREATE INDEX IF NOT EXISTS data_changes_organisation_changed_at
  ON history.data_changes (organisation_id, changed_at);
CREATE INDEX IF NOT EXISTS data_changes_row
  ON history.data_changes (table_name, row_id, id);
CREATE INDEX IF NOT EXISTS data_changes_actor_changed_at
  ON history.data_changes (actor_user_id, changed_at);
CREATE INDEX IF NOT EXISTS data_changes_request
  ON history.data_changes (request_id);

REVOKE ALL ON history.data_changes FROM PUBLIC;
REVOKE ALL ON history.data_changes FROM app_user;

-- ─── 3. The trigger function ────────────────────────────────────────────────────
-- SECURITY DEFINER with a fixed search_path, so it writes as the owner whatever role made the
-- change, and nothing on the caller's search_path can stand in for a name it uses.
CREATE OR REPLACE FUNCTION history.record_change() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
  old_row jsonb;
  new_row jsonb;
  whole   jsonb;
  actor   jsonb;
  fields  text[] := '{}';
  secret  text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_row := to_jsonb(OLD);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_row := to_jsonb(NEW);
  END IF;
  whole := COALESCE(new_row, old_row);

  IF TG_OP = 'UPDATE' THEN
    SELECT COALESCE(array_agg(key ORDER BY key), '{}')
      INTO fields
      FROM jsonb_object_keys(new_row) AS key
     WHERE key NOT IN ('updated_at', 'last_seen_at')
       AND new_row -> key IS DISTINCT FROM old_row -> key;

    IF cardinality(fields) = 0 THEN
      RETURN NULL;
    END IF;

    -- Only the columns that changed, before and after.
    SELECT jsonb_object_agg(key, old_row -> key), jsonb_object_agg(key, new_row -> key)
      INTO old_row, new_row
      FROM unnest(fields) AS key;
  END IF;

  FOR secret IN SELECT key FROM jsonb_object_keys(whole) AS key WHERE right(key, 5) = '_hash' LOOP
    IF old_row ? secret AND old_row -> secret <> 'null'::jsonb THEN
      old_row := jsonb_set(old_row, ARRAY[secret], '"<hidden>"');
    END IF;
    IF new_row ? secret AND new_row -> secret <> 'null'::jsonb THEN
      new_row := jsonb_set(new_row, ARRAY[secret], '"<hidden>"');
    END IF;
  END LOOP;

  actor := NULLIF(current_setting('app.actor', true), '')::jsonb;

  INSERT INTO history.data_changes (
    organisation_id, table_name, row_id, operation, changed_fields, old_values, new_values,
    actor_kind, actor_user_id, actor_role, actor_device_id, request_id, ip_address, user_agent
  ) VALUES (
    -- organisations is keyed by its own id; every other tenant table by organisation_id.
    CASE
      WHEN TG_TABLE_NAME = 'organisations' THEN (whole ->> 'id')::uuid
      ELSE (whole ->> 'organisation_id')::uuid
    END,
    TG_TABLE_NAME,
    whole ->> 'id',
    TG_OP,
    fields,
    old_row,
    new_row,
    COALESCE(actor ->> 'kind', 'SYSTEM'),
    (actor ->> 'userId')::uuid,
    actor ->> 'role',
    (actor ->> 'deviceId')::uuid,
    (actor ->> 'requestId')::uuid,
    (actor ->> 'ip')::inet,
    actor ->> 'userAgent'
  );

  RETURN NULL;
END
$fn$;

REVOKE ALL ON FUNCTION history.record_change() FROM PUBLIC;

-- ─── 4. A trigger on every table ────────────────────────────────────────────────
-- Creates the trigger only where it is missing, so running it again takes no lock on a table
-- that already has one. Returns how many it added.
CREATE OR REPLACE FUNCTION history.attach_change_triggers() RETURNS integer
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
  target   record;
  attached integer := 0;
BEGIN
  FOR target IN
    SELECT c.relname AS table_name
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind = 'r'
       AND c.relname NOT IN (
         'audit_logs',
         'refresh_tokens',
         'webhook_events',
         'call_transcript_turns',
         '_prisma_migrations',
         '_openhours_sql_migrations'
       )
       AND NOT EXISTS (
         SELECT 1 FROM pg_trigger t
          WHERE t.tgrelid = c.oid AND t.tgname = 'record_data_change'
       )
     ORDER BY c.relname
  LOOP
    EXECUTE format(
      'CREATE TRIGGER record_data_change AFTER INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION history.record_change()',
      target.table_name
    );
    attached := attached + 1;
  END LOOP;

  RETURN attached;
END
$fn$;

REVOKE ALL ON FUNCTION history.attach_change_triggers() FROM PUBLIC;

SELECT history.attach_change_triggers();
