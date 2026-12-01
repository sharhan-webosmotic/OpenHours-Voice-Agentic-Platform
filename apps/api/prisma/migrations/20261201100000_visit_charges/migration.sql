-- What a visit was charged, and how it was paid (D-031, 2026-12-01).
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change.
--
-- Additive: two service flags with defaults that keep every existing service as it was
-- (bookable, fixed price), a nullable payment mode on appointments, and one new table. Nothing
-- existing changes. Row-level security for the new table is applied by
-- `prisma/sql/007_visit_charges_rls.sql`, because `apply.ts` never re-runs an older file.
--
-- NOT PATIENT DATA in itself, but linked to a patient's visit: no amount is ever logged or put
-- in an audit row next to a name.
-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('CASH', 'UPI', 'CARD');

-- AlterTable
ALTER TABLE "services" ADD COLUMN     "bookable" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "price_at_visit" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "payment_mode" "PaymentMode";

-- CreateTable
CREATE TABLE "visit_charges" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "added_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "visit_charges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "visit_charges_organisation_id_appointment_id_idx" ON "visit_charges"("organisation_id", "appointment_id");

-- AddForeignKey
ALTER TABLE "visit_charges" ADD CONSTRAINT "visit_charges_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_charges" ADD CONSTRAINT "visit_charges_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_charges" ADD CONSTRAINT "visit_charges_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_charges" ADD CONSTRAINT "visit_charges_added_by_user_id_fkey" FOREIGN KEY ("added_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- A price decided at the visit has no fixed price: both at once would leave the desk unsure
-- which to charge.
ALTER TABLE "services" ADD CONSTRAINT "services_price_at_visit_has_no_price" CHECK (
  NOT "price_at_visit" OR "price_minor" IS NULL
);

-- Whole paise, never negative, and below ten lakh rupees: the same bounds the API enforces.
ALTER TABLE "visit_charges" ADD CONSTRAINT "visit_charges_amount_minor" CHECK (
  "amount_minor" >= 0 AND "amount_minor" <= 100000000
);
