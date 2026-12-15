-- A minor's guardian on the patient, and the caller's "under 18" answer on the appointment
-- (2026-12-15, compliance: DPDP consent for children).
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change. Apply it on the production server's PostgreSQL at deploy time.
--
-- Additive: every new column is nullable with no default, so every existing patient reads as
-- having no guardian recorded and every existing appointment as not asked, which is true.
--
-- PATIENT DATA: `guardian_name`, `guardian_relationship` and `minor_stated` describe a patient.
-- Never logged and never in an audit row (root CLAUDE.md rules 4 and 5).

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "guardian_consent_at" TIMESTAMPTZ(6),
ADD COLUMN     "guardian_consent_by_user_id" UUID,
ADD COLUMN     "guardian_name" TEXT,
ADD COLUMN     "guardian_relationship" TEXT;

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "minor_stated" BOOLEAN;

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_guardian_consent_by_user_id_fkey" FOREIGN KEY ("guardian_consent_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A consent is a time and a person, or neither: one without the other is not evidence.
ALTER TABLE "patients" ADD CONSTRAINT "patients_guardian_consent_complete"
  CHECK (("guardian_consent_at" IS NULL) = ("guardian_consent_by_user_id" IS NULL));

-- A consent names the guardian who gave it.
ALTER TABLE "patients" ADD CONSTRAINT "patients_guardian_consent_named"
  CHECK ("guardian_consent_at" IS NULL OR ("guardian_name" IS NOT NULL AND "guardian_relationship" IS NOT NULL));

-- Bounded as the API bounds them.
ALTER TABLE "patients" ADD CONSTRAINT "patients_guardian_name_length"
  CHECK ("guardian_name" IS NULL OR char_length("guardian_name") BETWEEN 1 AND 120);
ALTER TABLE "patients" ADD CONSTRAINT "patients_guardian_relationship_length"
  CHECK ("guardian_relationship" IS NULL OR char_length("guardian_relationship") BETWEEN 1 AND 60);
