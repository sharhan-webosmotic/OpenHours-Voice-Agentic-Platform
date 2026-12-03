-- The history of corrections to a visit's charges (D-033, 2026-12-03).
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change.
--
-- Additive: one enum and two new tables. Nothing existing changes. Row-level security for the
-- new tables is applied by `prisma/sql/008_visit_charge_revisions_rls.sql`, because `apply.ts`
-- never re-runs an older file.
--
-- The reason is free text the desk typed, so it may name a patient: it is never logged and
-- never put in an audit row. Amounts are never audited either (D-031).
-- CreateEnum
CREATE TYPE "ChargeRevisionSide" AS ENUM ('BEFORE', 'AFTER');

-- CreateTable
CREATE TABLE "visit_charge_revisions" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "changed_by_user_id" UUID,
    "reason" TEXT,
    "before_payment_mode" "PaymentMode",
    "after_payment_mode" "PaymentMode",
    "before_total_minor" INTEGER NOT NULL,
    "after_total_minor" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "visit_charge_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit_charge_revision_lines" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "side" "ChargeRevisionSide" NOT NULL,
    "position" INTEGER NOT NULL,
    "service_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "amount_minor" INTEGER NOT NULL,

    CONSTRAINT "visit_charge_revision_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "visit_charge_revisions_organisation_id_appointment_id_creat_idx" ON "visit_charge_revisions"("organisation_id", "appointment_id", "created_at");

-- CreateIndex
CREATE INDEX "visit_charge_revision_lines_organisation_id_revision_id_idx" ON "visit_charge_revision_lines"("organisation_id", "revision_id");

-- AddForeignKey
ALTER TABLE "visit_charge_revisions" ADD CONSTRAINT "visit_charge_revisions_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_charge_revisions" ADD CONSTRAINT "visit_charge_revisions_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_charge_revisions" ADD CONSTRAINT "visit_charge_revisions_changed_by_user_id_fkey" FOREIGN KEY ("changed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_charge_revision_lines" ADD CONSTRAINT "visit_charge_revision_lines_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_charge_revision_lines" ADD CONSTRAINT "visit_charge_revision_lines_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "visit_charge_revisions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_charge_revision_lines" ADD CONSTRAINT "visit_charge_revision_lines_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A reason is a sentence, not a document: the same bound the API enforces.
ALTER TABLE "visit_charge_revisions" ADD CONSTRAINT "visit_charge_revisions_reason_length" CHECK (
  "reason" IS NULL OR char_length("reason") BETWEEN 1 AND 500
);

-- A total is a sum of at most 30 lines of at most ten lakh rupees each, never negative.
ALTER TABLE "visit_charge_revisions" ADD CONSTRAINT "visit_charge_revisions_totals" CHECK (
  "before_total_minor" >= 0 AND "after_total_minor" >= 0
);

-- Whole paise, never negative, and below ten lakh rupees: the bounds of `visit_charges`.
ALTER TABLE "visit_charge_revision_lines" ADD CONSTRAINT "visit_charge_revision_lines_amount_minor" CHECK (
  "amount_minor" >= 0 AND "amount_minor" <= 100000000
);

ALTER TABLE "visit_charge_revision_lines" ADD CONSTRAINT "visit_charge_revision_lines_position" CHECK (
  "position" >= 0
);
