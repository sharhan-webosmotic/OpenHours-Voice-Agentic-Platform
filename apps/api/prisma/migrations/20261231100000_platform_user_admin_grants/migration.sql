-- What each internal admin may do, section by section (D-050).
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change.
--
-- Additive: one nullable column, so existing rows and every running query are unchanged. The
-- policies, the grants to app_user and the change history trigger on `users` already cover it,
-- so there is no new file in prisma/sql.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "admin_grants" JSONB;

-- An internal admin who already exists keeps exactly what the role could do until today. Without
-- this they would be locked out of everything, because nothing is implied: no value, no access.
--
-- In a block with platform scope set for its own transaction: row-level security is forced on
-- `users`, so an owner that is not a superuser would otherwise match no row and say nothing.
DO $$
BEGIN
  PERFORM set_config('app.platform', 'on', true);

  UPDATE "users"
  SET "admin_grants" = '{
    "clinics": ["read", "write", "update", "delete"],
    "profile": ["read", "update"],
    "hours": ["read", "update"],
    "doctors": ["read"],
    "services": ["read"],
    "booking": ["read", "update"],
    "people": ["read", "write"],
    "weekly_report": ["read", "update"],
    "agent": ["read", "write", "update"],
    "greeting": ["read", "update"],
    "answers": ["read", "update"],
    "recording": ["read", "update"],
    "ai_hours": ["read"],
    "appointments": ["read"],
    "patients": ["read"],
    "calls": ["read"],
    "reports": ["read"],
    "activity": ["read"]
  }'::jsonb
  WHERE "role" = 'INTERNAL_ADMIN';
END
$$;

-- Only an internal admin has sections: everybody else's access is their role. Held here as well,
-- so grants left on a person who changed role can never come back to life.
ALTER TABLE "users" ADD CONSTRAINT "users_admin_grants" CHECK (
  "admin_grants" IS NULL
  OR ("role" = 'INTERNAL_ADMIN' AND jsonb_typeof("admin_grants") = 'object')
);
