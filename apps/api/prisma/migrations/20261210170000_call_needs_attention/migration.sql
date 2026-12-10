-- A call the voice agent flagged as needing the clinic's attention (client requirement 7, D-037).
--
-- Awaiting the second-person review every migration needs, and not applied to any shared
-- database by this change. Generated with `prisma migrate diff` from the previous schema,
-- because the usual helper needs Docker, and not yet run against a database.
--
-- Additive: a boolean with a default, so every existing call reads as not flagged, which is true
-- (the agent had no such output before), and one nullable text column.
--
-- PATIENT DATA: `attention_reason` is the agent's own words about the call. Never logged and
-- never in an audit row (root CLAUDE.md rules 4 and 5). Bounded at 300 characters, as the
-- parser cuts it.

-- AlterTable
ALTER TABLE "calls" ADD COLUMN     "attention_reason" TEXT,
ADD COLUMN     "needs_attention" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "calls" ADD CONSTRAINT "calls_attention_reason_length"
  CHECK ("attention_reason" IS NULL OR char_length("attention_reason") <= 300);
