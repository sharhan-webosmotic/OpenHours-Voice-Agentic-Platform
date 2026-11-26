-- A second number to reach a patient on, beside the one their record is found by.
--
-- Approved by the clinic on 2026-11-24. Awaiting the second-person review every migration
-- needs, and not applied to any shared database by this change.
--
-- WHY A SECOND COLUMN RATHER THAN A DIFFERENT `phone`. `phone` is how a caller is found
-- again: the voice agent identifies a caller by the line they ring from, never by a number
-- they say (Feature 3 review, C2). A son booking for his father from his own phone must
-- still find the booking from that phone, so `phone` stays his line. The father's own
-- number, which the clinic needs to reach him, is this column. It is NEVER searched: if it
-- were, anybody could put a stranger's number on a record and that stranger would hear its
-- appointments read back.
--
-- PATIENT DATA. Never logged, never in an audit row, nulled for a platform role's masked
-- read, exactly as `phone`.
--
-- Additive and nullable, so it is safe on a populated table: existing patients have none.
ALTER TABLE "patients" ADD COLUMN "contact_phone" TEXT;

-- E.164, bounded in the database as the application bounds it.
ALTER TABLE "patients" ADD CONSTRAINT "patients_contact_phone_e164"
  CHECK ("contact_phone" ~ '^\+[1-9][0-9]{6,14}$');
