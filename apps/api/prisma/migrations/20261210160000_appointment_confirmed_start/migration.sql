-- The start an appointment had when it was confirmed (client requirements, 2026-12-10, D-036).
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change. Generated with `prisma migrate diff` from the previous schema,
-- because the usual helper needs Docker, and not yet run against a database.
--
-- Additive: one nullable column, and no backfill. A confirmed appointment moves only from this
-- time to 7 days after its day. A row confirmed before the column existed keeps NULL, and the
-- service then uses the row's own start, which is the best that can be known for it.

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "confirmed_start_at" TIMESTAMPTZ(6);
