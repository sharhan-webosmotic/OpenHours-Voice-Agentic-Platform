-- A prescription as the clinic actually keeps it: a photo or PDF of what the doctor wrote.
--
-- Approved by the clinic on 2026-11-24: marking a visit done needs a prescription, staff
-- usually record it, and the doctor writes on paper. Awaiting the second-person review every
-- migration needs, and not applied to any shared database by this change.
--
-- THE FILE IS NOT IN THE DATABASE. It is a private object in the recordings bucket under
-- `prescriptions/<organisation id>/<prescription id>`, ids only, and is only ever served as a
-- short-lived presigned URL (D-007, D-018). These columns say where it is and what it is.
--
-- PATIENT DATA, the file itself. The key carries no name, and none of these columns is ever
-- logged or put in an audit row.
--
-- Additive and nullable, so it is safe on a populated table: a prescription written as typed
-- items (the original design, `prescription_items`) simply has no file.
ALTER TABLE "prescriptions" ADD COLUMN "file_key" TEXT;
ALTER TABLE "prescriptions" ADD COLUMN "file_content_type" TEXT;
ALTER TABLE "prescriptions" ADD COLUMN "file_size_bytes" INTEGER;

-- The three arrive together or not at all, and only the types the upload accepts.
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_file_complete" CHECK (
  ("file_key" IS NULL AND "file_content_type" IS NULL AND "file_size_bytes" IS NULL)
  OR ("file_key" IS NOT NULL AND "file_content_type" IS NOT NULL AND "file_size_bytes" IS NOT NULL)
);
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_file_content_type" CHECK (
  "file_content_type" IN ('image/jpeg', 'image/png', 'application/pdf')
);
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_file_size" CHECK (
  "file_size_bytes" > 0 AND "file_size_bytes" <= 10485760
);
