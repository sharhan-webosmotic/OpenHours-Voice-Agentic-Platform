-- Previous medical reports a patient brings: a photo or PDF, uploaded at registration or
-- later from the profile (D-028). Stored exactly as the prescription file is (D-024).
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change.
--
-- THE FILE IS NOT IN THE DATABASE. It is a private object in the recordings bucket under
-- `patient-reports/<organisation id>/<report id>`, ids only, served only as a short-lived
-- presigned URL (D-007, D-018). These columns say where it is and what it is.
--
-- PATIENT DATA, the file itself. The key carries no name, the original file name is not
-- stored (it often holds the patient's name), and none of these columns is ever logged or
-- put in an audit row.
--
-- Additive: one new table, nothing existing changes. Row-level security for it is applied
-- by `prisma/sql/006_patient_reports_rls.sql`, because `apply.ts` never re-runs an older file.

-- CreateTable
CREATE TABLE "patient_reports" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "file_key" TEXT NOT NULL,
    "file_content_type" TEXT NOT NULL,
    "file_size_bytes" INTEGER NOT NULL,
    "uploaded_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "patient_reports_organisation_id_patient_id_created_at_idx" ON "patient_reports"("organisation_id", "patient_id", "created_at");

-- AddForeignKey
ALTER TABLE "patient_reports" ADD CONSTRAINT "patient_reports_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_reports" ADD CONSTRAINT "patient_reports_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_reports" ADD CONSTRAINT "patient_reports_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Only the types the upload accepts, and the same 10 MB bound as a prescription file.
ALTER TABLE "patient_reports" ADD CONSTRAINT "patient_reports_file_content_type" CHECK (
  "file_content_type" IN ('image/jpeg', 'image/png', 'application/pdf')
);
ALTER TABLE "patient_reports" ADD CONSTRAINT "patient_reports_file_size" CHECK (
  "file_size_bytes" > 0 AND "file_size_bytes" <= 10485760
);
