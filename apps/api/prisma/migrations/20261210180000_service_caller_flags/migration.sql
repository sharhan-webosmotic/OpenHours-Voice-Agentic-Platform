-- Whether the voice agent offers a service, and whether it is booked by a call back (client
-- requirement 8, D-038), for a service such as Panchakarma.
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change. Generated with `prisma migrate diff` from the previous schema,
-- because the usual helper needs Docker, and not yet run against a database.
--
-- Additive: two booleans whose defaults are what every existing service already does, offered
-- to callers and booked into a slot, so nothing about them changes.

-- AlterTable
ALTER TABLE "services" ADD COLUMN     "booked_by_callback" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "offered_to_callers" BOOLEAN NOT NULL DEFAULT true;
