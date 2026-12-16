-- The clinic owner's read of their own clinic's change history (D-044).
--
-- 010 closed `history` to the API entirely. The Activity log page needs one way in, so this
-- adds exactly one: a function that returns a page of the history for the clinic the
-- transaction is scoped to, and nothing else. app_user still has no privilege on the table
-- itself, so it can read the history only through this function, only for its own tenant,
-- and never change or delete a row.
--
-- WHICH CLINIC comes from `app.org_id`, the same transaction-local setting row-level security
-- reads (src/db/tenant-client.ts), never from an argument. Under platform scope it is empty
-- and the function returns nothing: platform roles get a read path of their own later
-- (docs/BACKLOG.md, H1).
--
-- ONE SAVE, ONE ENTRY. Several screens save a set by deleting the old rows and writing new
-- ones (a doctor's hours, the clinic's hours, a doctor's services, a visit's charges, the
-- clinic's questions and its phone numbers). The API groups the rows one transaction wrote and
-- compares the old set with the new, so the function returns `transaction_id`, and reads up to
-- 501 rows so a save is read whole. Which kinds of change come back is the caller's choice
-- (`operations`); NULL returns every kind.
--
-- The IP address comes back as text, without a /32 suffix, so the API passes it through as is.
--
-- Idempotent. The function is dropped first, so a database that ran an earlier draft of it
-- (with another return type) takes this one cleanly.

-- USAGE lets app_user call a function in the schema. It grants nothing on the table.
GRANT USAGE ON SCHEMA history TO app_user;

-- Keyset paging, newest first, within one clinic.
CREATE INDEX IF NOT EXISTS data_changes_organisation_id
  ON history.data_changes (organisation_id, id);

DROP FUNCTION IF EXISTS history.clinic_changes(
  bigint, integer, text, uuid, timestamptz, timestamptz, text[]
);

CREATE OR REPLACE FUNCTION history.clinic_changes(
  before_id    bigint,
  page_size    integer,
  table_filter text,
  actor_filter uuid,
  from_at      timestamptz,
  to_at        timestamptz,
  operations   text[]
)
RETURNS TABLE (
  id              bigint,
  changed_at      timestamptz,
  transaction_id  bigint,
  table_name      text,
  row_id          text,
  operation       text,
  changed_fields  text[],
  old_values      jsonb,
  new_values      jsonb,
  actor_kind      text,
  actor_user_id   uuid,
  actor_role      text,
  actor_device_id uuid,
  ip_address      text,
  user_agent      text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
  SELECT c.id, c.changed_at, c.transaction_id, c.table_name, c.row_id, c.operation,
         c.changed_fields, c.old_values, c.new_values, c.actor_kind, c.actor_user_id,
         c.actor_role, c.actor_device_id, host(c.ip_address), c.user_agent
    FROM history.data_changes c
   WHERE c.organisation_id = NULLIF(current_setting('app.org_id', true), '')::uuid
     AND (before_id IS NULL OR c.id < before_id)
     AND (table_filter IS NULL OR c.table_name = table_filter)
     AND (actor_filter IS NULL OR c.actor_user_id = actor_filter)
     AND (from_at IS NULL OR c.changed_at >= from_at)
     AND (to_at IS NULL OR c.changed_at < to_at)
     AND (operations IS NULL OR c.operation = ANY (operations))
   ORDER BY c.id DESC
   LIMIT LEAST(GREATEST(COALESCE(page_size, 50), 1), 501)
$fn$;

REVOKE ALL ON FUNCTION history.clinic_changes(
  bigint, integer, text, uuid, timestamptz, timestamptz, text[]
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION history.clinic_changes(
  bigint, integer, text, uuid, timestamptz, timestamptz, text[]
) TO app_user;
