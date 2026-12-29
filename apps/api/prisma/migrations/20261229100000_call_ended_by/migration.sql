-- Who ended a call: the caller, the voice agent, or neither.
-- Additive: a new enum type and one nullable column, so existing rows and every running
-- query are unchanged. Calls verified before this lands keep NULL.

-- CreateEnum
CREATE TYPE "CallEndedBy" AS ENUM ('CALLER', 'AGENT', 'OTHER');

-- AlterTable
ALTER TABLE "calls" ADD COLUMN "ended_by" "CallEndedBy";
