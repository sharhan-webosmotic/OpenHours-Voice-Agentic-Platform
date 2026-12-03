-- Row-level security for `visit_charge_revisions` and `visit_charge_revision_lines` (D-033),
-- added by migration 20261203070241.
--
-- The same reason 004, 006 and 007 exist: `apply.ts` records each file as applied and never
-- runs it again, so on a database that already had 001 to 007 a new tenant table would be left
-- with NO POLICY, NOT ENABLED and NOT FORCED. A fresh database gets the policy either way.
--
-- The loop is repeated verbatim from 004, so this file is a complete statement of what it
-- applies. It is idempotent: DROP POLICY IF EXISTS, then CREATE.

-- ─── 1. Row-level security and grants for every tenant table ────────────────────
DO $$
DECLARE
  target record;
BEGIN
  FOR target IN
    SELECT c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organisation_id' AND a.attnum > 0
    WHERE n.nspname = 'public' AND c.relkind = 'r'
    ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target.table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target.table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', target.table_name);
    EXECUTE format($pol$
      CREATE POLICY tenant_isolation ON %I
        USING (
          organisation_id = NULLIF(current_setting('app.org_id', true), '')::uuid
          OR current_setting('app.platform', true) = 'on'
        )
        WITH CHECK (
          organisation_id = NULLIF(current_setting('app.org_id', true), '')::uuid
          OR current_setting('app.platform', true) = 'on'
        )
    $pol$, target.table_name);

    IF target.table_name = 'audit_logs' THEN
      EXECUTE 'REVOKE ALL ON audit_logs FROM app_user';
      EXECUTE 'GRANT SELECT, INSERT ON audit_logs TO app_user';
    ELSE
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_user', target.table_name);
    END IF;
  END LOOP;
END
$$;
