-- Where a patient lives, and what they were asked when booking (client requirements,
-- 2026-12-10).
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change. Generated with `prisma migrate diff` from the previous schema,
-- because the usual helper needs Docker, and not yet run against a database.
--
-- Additive: five nullable columns. Existing patients and appointments keep NULL, which means
-- "not asked", so nothing about them changes.
--
-- PATIENT DATA: an area and a city, and the names of a patient's reports. Never logged and
-- never in an audit row (root CLAUDE.md rules 4 and 5).

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "area" TEXT,
ADD COLUMN     "city" TEXT;

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "angiography" BOOLEAN,
ADD COLUMN     "blood_report" BOOLEAN,
ADD COLUMN     "other_reports" TEXT;

-- The same bounds the API enforces: an area or a city is a name, not an address.
ALTER TABLE "patients" ADD CONSTRAINT "patients_area_length" CHECK (char_length("area") <= 120);
ALTER TABLE "patients" ADD CONSTRAINT "patients_city_length" CHECK (char_length("city") <= 120);
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_other_reports_length" CHECK (
  char_length("other_reports") <= 500
);
