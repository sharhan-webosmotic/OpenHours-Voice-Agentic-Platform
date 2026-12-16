-- The clinic's AI hours, set on the dashboard and followed by every CallFlow phone (D-041,
-- 2026-12-16).
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change.
--
-- Additive: two new tables, the hours and the phones chosen for hours not meant for every
-- phone. Nothing existing changes. The per-SIM `ai_hours` rows are left in
-- place, no longer read or written, and are dropped later in their own reviewed migration
-- (docs/BACKLOG.md). Row-level security for the new table is applied by
-- `prisma/sql/010_clinic_ai_hours_rls.sql`, because `apply.ts` never re-runs an older file.

-- CreateTable
CREATE TABLE "clinic_ai_hours" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "name" TEXT,
    "days_mask" INTEGER NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "all_phones" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_user_id" UUID,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "clinic_ai_hours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinic_ai_hours_phones" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "clinic_ai_hours_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clinic_ai_hours_phones_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clinic_ai_hours_organisation_id_idx" ON "clinic_ai_hours"("organisation_id");

-- CreateIndex
CREATE INDEX "clinic_ai_hours_phones_organisation_id_device_id_idx" ON "clinic_ai_hours_phones"("organisation_id", "device_id");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_ai_hours_phones_clinic_ai_hours_id_device_id_key" ON "clinic_ai_hours_phones"("clinic_ai_hours_id", "device_id");

-- AddForeignKey
ALTER TABLE "clinic_ai_hours" ADD CONSTRAINT "clinic_ai_hours_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_ai_hours" ADD CONSTRAINT "clinic_ai_hours_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_ai_hours" ADD CONSTRAINT "clinic_ai_hours_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_ai_hours_phones" ADD CONSTRAINT "clinic_ai_hours_phones_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_ai_hours_phones" ADD CONSTRAINT "clinic_ai_hours_phones_clinic_ai_hours_id_fkey" FOREIGN KEY ("clinic_ai_hours_id") REFERENCES "clinic_ai_hours"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_ai_hours_phones" ADD CONSTRAINT "clinic_ai_hours_phones_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The rules the API enforces, held by the database as well, exactly as on `ai_hours`.

ALTER TABLE "clinic_ai_hours" ADD CONSTRAINT "clinic_ai_hours_days_mask" CHECK ("days_mask" BETWEEN 1 AND 127);

-- An end before the start runs past midnight. An end equal to the start means nothing.
ALTER TABLE "clinic_ai_hours" ADD CONSTRAINT "clinic_ai_hours_window" CHECK (
  "start_minute" BETWEEN 0 AND 1439
  AND "end_minute" BETWEEN 0 AND 1439
  AND "start_minute" <> "end_minute"
);

ALTER TABLE "clinic_ai_hours" ADD CONSTRAINT "clinic_ai_hours_version" CHECK ("version" >= 1);

ALTER TABLE "clinic_ai_hours" ADD CONSTRAINT "clinic_ai_hours_name_length" CHECK (
  "name" IS NULL OR char_length("name") BETWEEN 1 AND 60
);
