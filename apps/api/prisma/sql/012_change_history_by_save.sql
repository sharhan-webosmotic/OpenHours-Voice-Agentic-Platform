-- The Activity log reads one save as one entry (D-042, amended 2026-12-16).
--
-- Several screens save a set by deleting the old rows and writing new ones: a doctor's hours,
-- the clinic's hours, a doctor's services, a visit's charges, the clinic's questions and its
-- phone numbers. Read row by row, an edit of one doctor's Monday looked like five rows added.
-- The API now groups the rows one transaction wrote and compares the old set with the new, so
-- this function also returns `transaction_id`, and reads up to 501 rows so a save is read
-- whole. The page now shows deletions too, so the API reads every kind of row.
--
-- 011's function is replaced rather than edited: 011 may already be applied somewhere. Its
-- return type changes, so it is dropped first. Idempotent.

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
