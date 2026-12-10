-- CallFlow phones: sign-in details, SIMs and AI hours (D-034, 2026-12-10).
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change.
--
-- Additive: two enums, seven nullable columns on `devices` and two new tables. Nothing
-- existing changes, and no existing row needs a value. Row-level security for the new tables
-- is applied by `prisma/sql/009_callflow_devices_rls.sql`, because `apply.ts` never re-runs an
-- older file.
--
-- The old `forwarding_schedules`, `forwarding_events` and `pairing_codes` tables are left in
-- place, unused, and are dropped later in their own reviewed migration (docs/BACKLOG.md).
-- CreateEnum
CREATE TYPE "sim_forwarding_status" AS ENUM ('NOT_SET', 'SET_NOT_TESTED', 'VERIFIED');

-- CreateEnum
CREATE TYPE "ai_hours_source" AS ENUM ('DASHBOARD', 'DEVICE');

-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "android_version" TEXT,
ADD COLUMN     "app_version" TEXT,
ADD COLUMN     "install_id" TEXT,
ADD COLUMN     "manufacturer" TEXT,
ADD COLUMN     "model" TEXT,
ADD COLUMN     "signed_in_at" TIMESTAMPTZ(6),
ADD COLUMN     "signed_in_user_id" UUID;

-- CreateTable
CREATE TABLE "device_sims" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "slot" INTEGER NOT NULL,
    "sim_name" TEXT,
    "carrier_name" TEXT,
    "phone_number" TEXT,
    "forwarding_status" "sim_forwarding_status" NOT NULL DEFAULT 'NOT_SET',
    "verified_at" TIMESTAMPTZ(6),
    "removed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "device_sims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_hours" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "device_sim_id" UUID NOT NULL,
    "name" TEXT,
    "days_mask" INTEGER NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "source" "ai_hours_source" NOT NULL,
    "created_by_user_id" UUID,
    "updated_source" "ai_hours_source" NOT NULL,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_hours_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "device_sims_organisation_id_device_id_idx" ON "device_sims"("organisation_id", "device_id");

-- CreateIndex
CREATE UNIQUE INDEX "device_sims_device_id_slot_key" ON "device_sims"("device_id", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "device_sims_id_device_id_key" ON "device_sims"("id", "device_id");

-- CreateIndex
CREATE INDEX "ai_hours_organisation_id_device_id_idx" ON "ai_hours"("organisation_id", "device_id");

-- CreateIndex
CREATE INDEX "ai_hours_device_sim_id_idx" ON "ai_hours"("device_sim_id");

-- CreateIndex
CREATE UNIQUE INDEX "devices_organisation_id_install_id_key" ON "devices"("organisation_id", "install_id");

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_signed_in_user_id_fkey" FOREIGN KEY ("signed_in_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_sims" ADD CONSTRAINT "device_sims_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_sims" ADD CONSTRAINT "device_sims_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_hours" ADD CONSTRAINT "ai_hours_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_hours" ADD CONSTRAINT "ai_hours_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_hours" ADD CONSTRAINT "ai_hours_device_sim_id_device_id_fkey" FOREIGN KEY ("device_sim_id", "device_id") REFERENCES "device_sims"("id", "device_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_hours" ADD CONSTRAINT "ai_hours_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_hours" ADD CONSTRAINT "ai_hours_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- The rules the API enforces, held by the database as well, so no path around the API can
-- store a window that means nothing or a SIM slot no phone has.

-- A phone's identifier and details are bounded client input.
ALTER TABLE "devices" ADD CONSTRAINT "devices_install_id_length" CHECK (
  "install_id" IS NULL OR char_length("install_id") BETWEEN 8 AND 128
);

ALTER TABLE "devices" ADD CONSTRAINT "devices_details_length" CHECK (
  ("manufacturer" IS NULL OR char_length("manufacturer") <= 100)
  AND ("model" IS NULL OR char_length("model") <= 100)
  AND ("android_version" IS NULL OR char_length("android_version") <= 20)
  AND ("app_version" IS NULL OR char_length("app_version") <= 30)
);

-- Who signed the phone in and when are recorded together or not at all.
ALTER TABLE "devices" ADD CONSTRAINT "devices_signed_in_pair" CHECK (
  ("signed_in_user_id" IS NULL) = ("signed_in_at" IS NULL)
);

ALTER TABLE "device_sims" ADD CONSTRAINT "device_sims_slot" CHECK ("slot" BETWEEN 1 AND 4);

ALTER TABLE "device_sims" ADD CONSTRAINT "device_sims_text_length" CHECK (
  ("sim_name" IS NULL OR char_length("sim_name") <= 100)
  AND ("carrier_name" IS NULL OR char_length("carrier_name") <= 100)
);

ALTER TABLE "device_sims" ADD CONSTRAINT "device_sims_phone_number_e164" CHECK (
  "phone_number" IS NULL OR "phone_number" ~ '^\+[1-9][0-9]{6,14}$'
);

-- A SIM has a verification time exactly when it is verified.
ALTER TABLE "device_sims" ADD CONSTRAINT "device_sims_verified_at" CHECK (
  ("forwarding_status" = 'VERIFIED') = ("verified_at" IS NOT NULL)
);

ALTER TABLE "ai_hours" ADD CONSTRAINT "ai_hours_days_mask" CHECK ("days_mask" BETWEEN 1 AND 127);

-- An end before the start runs past midnight. An end equal to the start means nothing.
ALTER TABLE "ai_hours" ADD CONSTRAINT "ai_hours_window" CHECK (
  "start_minute" BETWEEN 0 AND 1439
  AND "end_minute" BETWEEN 0 AND 1439
  AND "start_minute" <> "end_minute"
);

ALTER TABLE "ai_hours" ADD CONSTRAINT "ai_hours_version" CHECK ("version" >= 1);

ALTER TABLE "ai_hours" ADD CONSTRAINT "ai_hours_name_length" CHECK (
  "name" IS NULL OR char_length("name") BETWEEN 1 AND 60
);

-- Hours made or edited on the phone name no dashboard user.
ALTER TABLE "ai_hours" ADD CONSTRAINT "ai_hours_device_source_has_no_user" CHECK (
  ("source" = 'DASHBOARD' OR "created_by_user_id" IS NULL)
  AND ("updated_source" = 'DASHBOARD' OR "updated_by_user_id" IS NULL)
);
