-- What Sarvam's model pulled out of a call after it ended: its summary, and the name the caller
-- gave. Sarvam sends both in the call-finished webhook as output variables (`call_summary`,
-- `user_name`), configured on the agent; the platform used to accept the map and drop it.
--
-- Approved by the clinic on 2026-11-30. Awaiting the second-person review every migration
-- needs, and not applied to any shared database by this change.
--
-- PATIENT DATA, both of them: a summary of a conversation with a patient, and a name. Neither
-- is ever logged or put in an audit row, as with the transcript beside them.
--
-- Additive and nullable, so it is safe on a populated table: a call from before, or one whose
-- agent has no such variables, simply has neither.
ALTER TABLE "calls" ADD COLUMN "summary" TEXT;
ALTER TABLE "calls" ADD COLUMN "caller_name" TEXT;
