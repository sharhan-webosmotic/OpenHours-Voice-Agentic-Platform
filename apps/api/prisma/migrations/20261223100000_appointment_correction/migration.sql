-- An owner's correction of a completed or not-visited appointment (D-046, amended).
-- Additive: two nullable columns, so existing rows and every running query are unchanged.
-- The length bound matches the 500 characters the API accepts.

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN "corrected_at" TIMESTAMPTZ(6),
ADD COLUMN "correction_reason" TEXT;

ALTER TABLE "appointments" ADD CONSTRAINT "appointments_correction_reason_length"
  CHECK ("correction_reason" IS NULL OR char_length("correction_reason") <= 500);
