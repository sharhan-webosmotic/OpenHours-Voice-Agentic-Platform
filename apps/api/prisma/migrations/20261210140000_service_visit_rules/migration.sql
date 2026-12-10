-- Consultation services carry the rule the voice agent picks them by (client requirements,
-- 2026-12-10): a first visit or a follow-up, each with or without an angiography to review,
-- a follow-up's longest gap since the last visit, and an advance taken at booking.
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change. Generated with `prisma migrate diff` from the previous schema,
-- because the usual helper needs Docker, and not yet run against a database.
--
-- Additive: one enum and three nullable columns. Every existing service keeps NULL in all
-- three, so nothing it does changes. Prices stay in `price_minor`, so they are edited in the
-- Services page and never written into the agent's prompt.

-- CreateEnum
CREATE TYPE "visit_rule" AS ENUM ('FIRST_VISIT', 'FIRST_VISIT_ANGIOGRAPHY', 'FOLLOW_UP', 'FOLLOW_UP_ANGIOGRAPHY');

-- AlterTable
ALTER TABLE "services" ADD COLUMN     "advance_minor" INTEGER,
ADD COLUMN     "follow_up_within_months" INTEGER,
ADD COLUMN     "visit_rule" "visit_rule";

-- A gap only means something on a follow-up, and is a real number of months: up to a century.
ALTER TABLE "services" ADD CONSTRAINT "services_follow_up_within_months" CHECK (
  "follow_up_within_months" IS NULL
  OR ("visit_rule" = 'FOLLOW_UP' AND "follow_up_within_months" BETWEEN 1 AND 1200)
);

-- Whole paise, never negative, and below ten lakh rupees: the same bounds as a price.
ALTER TABLE "services" ADD CONSTRAINT "services_advance_minor" CHECK (
  "advance_minor" IS NULL OR "advance_minor" BETWEEN 0 AND 100000000
);

-- One live service per rule (and per gap, for follow-ups), so the server never has two
-- answers to "which service is this caller's consultation". An inactive or removed one may
-- repeat a rule, so a price change can be made by replacing a service.
CREATE UNIQUE INDEX "services_one_per_visit_rule" ON "services" (
  "organisation_id", "visit_rule", COALESCE("follow_up_within_months", 0)
) WHERE "visit_rule" IS NOT NULL AND "active" AND "deleted_at" IS NULL;
