# Backlog

Work that is owed, committed to the repository so it is visible to everyone rather than only
to the machine holding `docs/ROADMAP.md`, which is git-ignored.

This file is for debt with a due point. It is not a ticket tracker and not a wish list: an
entry earns its place by naming what is missing, why it is owed, and the point by which it
must land. A settled choice goes in `docs/DECISIONS.md` instead. An entry is deleted when
the work lands, not marked done.

## Everything owed, at a glance

| Entry                                                                                    | What                                                           | Due                                                               |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------- |
| [V3](#v3-a-tool-body-that-fails-validation-is-spoken-as-the-request-is-invalid)          | Tool validation failures speak "The request is invalid."       | **Before a real patient call**                                    |
| [V4](#v4-a-caller-with-several-upcoming-appointments-cannot-move-or-cancel-one)          | No way to say which appointment to move or cancel              | **Before a real patient call**                                    |
| [V6](#v6-recording-is-off-for-the-pilot-and-off-is-not-enforced)                         | Recording is off but not enforced, and on needs master-v2      | **Before a real patient call**                                    |
| [V5](#v5-a-retried-voice-booking-can-make-a-second-appointment)                          | Booking idempotency rests on a client-supplied key             | Before a second clinic                                            |
| [M1-03](#m1-03-openapi-document-and-generated-client)                                    | OpenAPI document, drift check and generated client             | With M1-14, right after the first real call. Slipped twice        |
| [M1-14](#m1-14-replace-the-appplatform-guc-with-a-separate-platform-database-role)       | The platform database role replacing `app.platform`            | After the first real call, before a load test or a second clinic  |
| [V2](#v2-a-racing-voice-booking-can-answer-call-you-back-instead-of-slot-taken)          | Racing voice bookings occasionally answer "call you back"      | **Must be understood before a second clinic**                     |
| [T1](#t1-foreign-keys-do-not-carry-the-organisation-so-a-scalar-id-can-link-two-clinics) | Composite tenant foreign keys                                  | Before a second clinic                                            |
| [V1](#v1-the-audit-trail-cannot-name-the-voice-agent-as-an-actor)                        | The audit trail cannot name the voice agent                    | Before a second clinic takes live calls                           |
| [R1](#r1-where-patient-data-is-held-is-not-written-down-as-a-decision)                   | Where patient data is held, written down as a decision         | Before a second clinic is onboarded or a hospital group is quoted |
| [B1](#b1-no-restore-from-the-backups-has-been-recorded)                                  | No restore from the backups has been recorded                  | **Now**, and monthly after                                        |
| [S1](#s1-whether-sarvams-interactions-list-tells-an-unknown-call-apart)                  | Whether Sarvam's interactions list tells an unknown call apart | The first Sarvam session with credentials                         |
| [S2](#s2-four-sarvam-behaviours-the-design-rests-on-are-undocumented)                    | Four undocumented Sarvam behaviours the design rests on        | The first real call, answered before a second clinic              |
| [P1](#p1-the-built-screens-have-not-been-reviewed-against-the-prototype)                 | Prototype fidelity review of the built screens                 | Before the dashboard is shown to a second clinic                  |
| [F3R](#f3r-what-the-trimmed-feature-3-review-did-not-cover)                              | The rest of what the trimmed Feature 3 review did not cover    | Before go-live                                                    |
| [F2M](#f2m-feature-2-minor-findings-left-open)                                           | Feature 2 Minor findings left open                             | Before a second clinic                                            |
| [I10](#i10-uniform-login-timing-is-claimed-as-a-control-and-asserted-nowhere)            | Uniform login timing claimed and not asserted                  | With the M7 security audit                                        |
| [CF1](#cf1-the-pre-callflow-forwarding-tables-are-still-in-the-schema)                   | Old pairing and forwarding tables still in the schema          | Before a second clinic                                            |
| [CF2](#cf2-the-per-sim-ai_hours-table-is-still-in-the-schema)                            | Per-SIM `ai_hours` table still in the schema                   | Before a second clinic                                            |

---

## M1-03 OpenAPI document and generated client

**Due: in the same slot as M1-14, immediately after the pilot clinic's first real call
works. This is its SECOND slip.**

**The slips, recorded honestly.** It was first due before the third feature slice. The third
feature slice is the clinic dashboard, and it did not land there either: the dashboard's
patients, appointments, availability, agenda and call endpoints were hand-written into
`packages/api-client` in the same pattern as `clinics.ts`, on the reasoning that RTK Query's
code generation works from an OpenAPI document, so building the document after the pilot call
is also when the generator pays off most rather than merely when it is convenient.

**The cost is growing, and it is now the largest single piece of debt in this repository.**
Five auth endpoints became twenty when the pilot clinic feature added fifteen, and the clinic
dashboard adds roughly twenty more across patients, appointments, availability, agenda and
calls. Every one of them is a hand-maintained description of a contract the API already
describes in zod, which means every one is a place the two can disagree silently. The gate
cannot catch that, because the drift leg is exactly what this ticket owes.

`packages/api-client` is described throughout the repository as generated from an OpenAPI
document. Neither exists. The document was to be generated from the zod schemas that every
route already registers through `registerRoute` (`apps/api/src/common/route-registry.ts`),
and the client was to be generated from the document.

**Why it is owed now:** `pnpm check` used to end with an `openapi:check` leg that was a stub
printing "not yet implemented" and exiting 0. The gate therefore reported an OpenAPI drift
check it was not performing. The leg and both stub scripts were removed in the sign-in
feature rather than made to fail, because a leg that fails on every commit until M1-03 lands
would have made the gate red for the whole feature and a permanently red gate is ignored in
the same way a permanently green one is. So the gate now asserts exactly what it runs, and
the drift check is owed back.

**What landing it means:** generate the document from the registry, commit it, add a drift
leg to `pnpm check` and to CI that fails when the committed document and the registry
disagree, generate `packages/api-client` from it, and replace the hand-written client the
sign-in feature added for the five auth endpoints.

**It now owes more than five endpoints.** The pilot clinic feature added
`packages/api-client/src/clinics.ts` by hand: fifteen clinic configuration endpoints, their
request and response types, and a second copy of the four-line problem+json parser from
`client.ts`. Written by hand for the same reason as the auth five, which is that the front-end
rules forbid a raw `fetch` in a feature and the generator does not exist, and recorded here
rather than left for whoever picks this ticket up to discover. The request types are at least
not a new description of anything: they are the zod-inferred types from `@clinicai/shared`
that the API parses with.

**Blocking detail:** the zod-4 compatibility of `@asteasolutions/zod-to-openapi` 9.1,
`openapi-typescript` 7.13 and `openapi-fetch` 0.17 has never been exercised. That is the
open "VERIFY zod 4 compatibility on Day 1" item in `docs/STACK.md`, and it is the first
thing M1-03 has to settle, because an incompatible generator changes the approach rather
than the schedule.

---

## M1-14 Replace the app.platform GUC with a separate platform database role

**Due: immediately after the real call works, and before either a load test or a second
clinic.**

D-008 says this lands before the voice work starts. It did not, and that was a deliberate
decision taken with the measurements in front of us rather than a thing that was forgotten.

**Why it was not blocking at pilot scale.** The 13x figure in D-008, 32.1 ms against 2.45 ms,
was measured on 50,000 rows. The pilot is one clinic with a handful of patients, where a
sequential scan over a tiny table costs microseconds, so the non-indexable policy predicate
does not threaten M3's requirement of voice tool endpoints at p95 under 400 ms. The
self-escalation half of D-008 is not reachable from outside the API process. Landing a change
to all 25 row-level security policies in the middle of the dashboard feature would have delayed
the pilot call for a risk that the pilot's own shape does not carry.

**Why the condition is a load test or a second clinic, not a date.** Both are the points at
which the reasoning above stops being true. A load test is run against row counts where the
sequential scan is the measured problem, and a second clinic is the point at which one tenant's
compromise reaching another stops being hypothetical. Either one arriving before this lands
means this lands first.

**What landing it means:** remove the `OR current_setting('app.platform', true) = 'on'`
disjunct from all 25 policies in `apps/api/prisma/sql/`, add an `app_platform` database role
with its own policies, and point the three scripts that currently set the GUC
(`seed.ts`, `bootstrap-super-admin.ts`, `provision-clinic.ts`) and the test support in
`apps/api/tests/support/db.ts` at that role instead.

**IT ALSO BREAKS EVERY PLATFORM READ OF A CLINIC UNLESS IT IS CHANGED IN THE SAME COMMIT.**
`asOrganisationSystem` (D-017), which serves a platform role's masked read of a clinic's
patients and appointments, sets `app.platform = 'on'` precisely so row-level security lets the
query through, and relies on the client extension to confine it to the named clinic. Remove the
GUC without pointing that function at the `app_platform` role and those reads return nothing.

The failure is fail-closed, so nothing leaks, and that is also why it would not be noticed
quickly: an internal admin would see an empty patient list and assume the clinic has no
patients. The tests that catch it are the positive controls in
`tests/platform-scope-isolation.test.ts` and `tests/clinic-dashboard.test.ts`, each of which
asserts that the clinic a platform role actually named is still readable. Run both after the
migration, not only the isolation assertions.

**WHAT M1-14 MUST PRESERVE, as acceptance criteria rather than as advice:**

1. A platform principal can still READ one named clinic's patients and appointments, masked.
   `asOrganisationSystem` must open whatever scope replaces `app.platform = 'on'`, which means
   connecting as, or switching to, the `app_platform` role for the life of that transaction.
2. The client extension must still INJECT `organisation_id` under the
   `platform-organisation` scope. The new role must not be given a policy so permissive that
   the injection becomes the only lock by accident: both locks, as for a clinic user.
3. A platform principal still cannot read a clinic it did not name. That is what the whole of
   `tests/platform-scope-isolation.test.ts` asserts, and it must pass unchanged.
4. The positive controls must pass, not merely the negative ones. A migration that makes every
   platform read return nothing satisfies every isolation assertion in the suite and breaks the
   product.
5. `tests/tenant-guc-reset.test.ts` must still pass or be replaced deliberately. It proves that
   a leaked session-level `app.platform` cannot widen a later transaction, and if the GUC is
   gone the test is about a mechanism that no longer exists: deleting it is correct, deleting
   it without replacing the property it protected is not.

---

## I10 Uniform login timing is claimed as a control and asserted nowhere

**Due: with the M7 security audit.**

`apps/api/src/common/passwords.ts`, `docs/FOUNDATION-REPORT.md` and the M1-01 ticket all treat
equal response timing between an unknown email and a wrong password as a control that stops an
attacker enumerating which addresses hold accounts. No test measures it. The test that covers
the two cases compares status, title and detail only, and the sole timing assertion anywhere in
the repository is in `src/common/uuid.test.ts`.

**Why it is owed:** two real asymmetries exist and are unmeasured. The known-email path performs
a database write, `recordFailedLogin`, that the unknown path does not. The decoy hash the
unknown path verifies against is built lazily on first use, so the first unknown-email request
in a fresh process pays an argon2 hash on top of the verify. Either could be large enough to
distinguish the paths, and neither is bounded by anything.

**Deliberately not fixed in the sign-in feature.** A timing test needs a tolerance, and a
tolerance picked without measuring on representative hardware is either so wide it asserts
nothing or so narrow it fails intermittently in CI, which is worse than no test. The decision
was to leave the behaviour as it stands rather than add a test of that shape mid-feature.

**What landing it means:** either add a test with an explicit, measured tolerance and warm the
decoy hash at startup so the first request is not an outlier, or stop describing uniform timing
as a verified control and record it in the source and the report as a best-effort mitigation.
One of the two must happen. What must not survive the audit is the present state, where the
comments claim a control the suite does not check.

## V1 The audit trail cannot name the voice agent as an actor

**Due: before a second clinic takes live calls.** Not before the pilot call, because the
information is recorded today, in the wrong place.

`audit_logs.actor_user_id` points at a user and `audit_logs.actor_role` IS the database's
`role` enum, which has six values and deliberately no `VOICE_AGENT` (D-021). So an
appointment booked, moved or cancelled by the agent is audited with no actor at all. Who did
it is recoverable only from `metadata.source` on a booking and `metadata.actorSource` on a
reschedule or a cancellation, both of which are conventions that nothing enforces.

**Why it matters:** this is a regulated domain and "who changed this appointment" is the
question an audit trail exists to answer. A convention answers it until somebody adds a write
path and forgets the metadata, and then the row is silently anonymous.

**What the fix probably is**, in order of preference:

1. An `actor_kind` column (`USER`, `VOICE_AGENT`, `SYSTEM`) with `actor_role` and
   `actor_user_id` nullable as now. Additive, and it makes the absence of a user explicit
   rather than indistinguishable from a bug.
2. Add `VOICE_AGENT` to the database `role` enum AND a CHECK constraint on `users.role`
   forbidding it. Smaller, but it puts a non-user value in a column named for users and
   relies on a constraint to keep it out of the one table that must not have it.

Either is a migration reviewed by a second person, and option 1 changes the audit reader and
its tests. `tests/voice-tools.test.ts` asserts the current shape, including the nulls, so the
test that has to change is the one that documents the gap.

---

## T1 Foreign keys do not carry the organisation, so a scalar id can link two clinics

**Due: before a second clinic, the same point as M1-14 (D-016).**

Every foreign key is single-column (`appointments.patient_id` references `patients(id)` alone).
PostgreSQL checks a foreign key without row-level security, so `appointment.update({ data: {
patientId: <another clinic's patient> } })` succeeds on any scope, including an ordinary clinic
user's. The tenant extension cannot see it: it is a scalar column write, not the nested
`connect` the extension now refuses (Feature 3 review, I3, recorded in D-017).

**The control today** is that every service resolves such an id inside its own scope before
writing it, so a foreign id is "not found" first. That is a convention, which is the thing
D-017 exists to replace.

**What is owed:** composite foreign keys, `(organisation_id, patient_id)` referencing
`patients (organisation_id, id)` and the same for every tenant-to-tenant reference, which needs
a unique index on `(organisation_id, id)` per parent table. Additive, and checked against
existing rows first, because a row already linked across clinics would make the constraint fail
to apply, which is itself worth knowing.

---

## V3 A tool body that fails validation is spoken as "The request is invalid."

**Due: before a real patient call.** A test call from a number that is not a patient record may
go ahead without it, and is in fact where this message is useful: it is the sign that a tool's
body template in Sarvam is wrong.

The voice tool router turns every 4xx into a 200 whose `message` is the error's `detail`
(`toSpokenError`, `apps/api/src/voice/tools.routes.ts`). That works for the service's own
refusals, which are written to be spoken. It does not work for the validator's, because
`validate()` (`apps/api/src/common/validate.ts`) is shared with the dashboard and its `detail` is
"The request is invalid." So a misnamed field, a date the model formatted wrongly or a time
outside `HH:MM` reaches the patient as a sentence that tells them nothing and offers nothing.

**Why it matters:** the bodies are filled by a language model from speech, so a malformed body
is an expected event on a live line, not only a configuration mistake. D-022 promises the caller
a sentence they can act on.

**What is owed:** a validation failure on `/voice/tools/*` answers with a human sentence that
offers a call back, the same shape as the router's other fallbacks. The failing field paths (never
values) stay in the log line so a broken template can still be diagnosed. A test sends an invalid
body to each of the six tools and asserts the sentence, and asserts the dashboard's own 400
problem document is unchanged.

---

## V4 A caller with several upcoming appointments cannot move or cancel one

**Due: before a real patient call.** A patient with a check-up and a follow-up already booked is
an ordinary patient, not an edge case.

`reschedule` and `cancel` act only on the caller's own line's upcoming appointments
(`locateAppointment`, `apps/api/src/voice/tools.service.ts`). With exactly one, it is used. With
several, the tool answers "Which day were you calling about?", but neither body has a field for
the answer, and the only other selector, `appointmentId`, is known to the agent only for an
appointment it booked earlier in the same call. So the question is asked and the answer can
never be used: in practice the caller is offered a call back.

**What is owed:** an optional `date` (`YYYY-MM-DD`, clinic-local, the same format as `book`) on
both bodies, naming the day of the appointment the caller means. The service matches it against
the caller's own upcoming appointments, converted to the clinic's zone. One match is acted on.
None is the existing call-back answer. Two on the same day asks for the time, or offers a call
back, rather than guessing. The new day of a reschedule keeps its own fields, so the two dates
must be named so that neither the model nor a reader can confuse them. The prompt and
`docs/operations/sarvam-configuration.md` are updated with the field, and tests cover one, none
and several appointments on the named day, and a date belonging to another line's appointment.

---

## V5 A retried voice booking can make a second appointment

**Due: before a second clinic.**

`book` recognises a retry only when the body carries both `callId` and `toolCallId`, or when an
`Idempotency-Key` header is sent (`idempotencyKey`, `apps/api/src/voice/tools.service.ts`). Both
are supplied by the client, and Sarvam is not known to supply either: whether a tool receives a
per-invocation id is UNKNOWN, and so is whether Sarvam retries a tool call at all (`docs/sarvam-contract.md`,
question 3). The configuration sheet therefore tells the operator to send neither,
because a fixed value would make every later booking a replay of the first. So today a retried
tool call books a second appointment if the slot allows it.

**What is owed:** the key is derived on the server from what identifies the booking: the clinic,
the caller's number, the service and the slot's start instant. It does not rely on a key the
client sends, and it does not depend on learning whether Sarvam retries: a retry and a repeated
request become the same thing, answered with the existing appointment and `replayed: true`.

**To settle when it is built:**

- Which number, when the caller's line is withheld: the spoken contact number the record is made
  with, or no derived key at all.
- Whether a deliberate second booking on one line, for the same service at the same start, must
  still be possible (two members of one family with two doctors). If it must, the doctor or the
  patient belongs in the key. The current code comment rejected a body-derived key for this
  reason, so the choice should be written down, not made silently.
- How long a derived key binds. An appointment that was cancelled must not make a later genuine
  booking of the same slot answer as a replay.

Tests: the same booking sent twice in sequence and ten times concurrently makes one appointment
and one patient record, with no header and no call identifiers.

---

## V6 Recording is off for the pilot, and off is not enforced

**Due: before a real patient call.** Both halves.

The pilot clinic's consent mode is `NOT_RECORDED`, confirmed by Sharhan on 2026-11-04. That is
true today only because nothing announces a recording to the caller and the clinic has chosen
not to record. Two things follow.

**Turning recording on needs a master-v2.** `v1` has no recording line, and its GREETING state
is fixed wording, so an announcement cannot be added through the clinic's settings. Recording
can be enabled only with a new prompt version whose greeting announces it, as `ANNOUNCEMENT`
with the exact words stored. The wording needs Dr. Sudhir's approval before it is landed,
because it is said to his patients on his behalf.

**Until then the recording path is untested end to end.** The download from Sarvam into our
bucket and the presigned playback in the call drawer have only ever run against stubs. They
stay untested until a clinic records with consent.

**`NOT_RECORDED` is a label, not a control.** Nothing reads it. Every ingested call queues the
recording job (`processWebhookEvent` returns `recordingQueued: true`,
`apps/api/src/voice/ingest.service.ts`), and `downloadRecording` copies whatever audio Sarvam
holds into our bucket. So if the Sarvam agent records, a clinic marked as not recording has
its patients' audio stored anyway. What is owed, before a real patient call: either the
recording job skips the copy when the clinic's mode is `NOT_RECORDED` (still running the call
verification it also does), or recording is confirmed switched off in the Sarvam agent and a
test call shows no audio arriving. The first is the control. The second is a configuration that
can drift.

---

## V2 A racing voice booking can answer "call you back" instead of "slot taken"

**Due: must be understood before a second clinic, and before the M3 load test.** Not fixed, and
deliberately not chased locally: the behaviour depends on how connections are handed out, which
differs between a developer machine and the production server.

**What was observed, 2026-11-04.** `tests/voice-tools.test.ts`, "one NEW caller whose booking is
retried ten times without a key: one record", failed once in three runs of `turbo run test`
with every suite running at once (load average 7 to 10 on six cores). Ten concurrent `book`
calls for one new caller and one slot. Data integrity held: one patient and one appointment,
exactly as asserted. What differed was one of the ten answers. One call booked, eight were told
the slot was taken, and one said "I am not able to do that right now. I can have somebody call you back.", which is the
sentence `toSpokenError` (`apps/api/src/voice/tools.routes.ts`) gives for an error nothing
anticipated. It did not happen in 150 further ten-way races run on their own on a quiet
machine, and the error behind it was not captured, because the test setup silences the logger.

**The hypothesis, unconfirmed.** Each `book` call runs in an interactive transaction, and an
interactive transaction first waits for a pooled connection. Prisma gives up after two seconds
(`maxWait`) with "Unable to start a transaction in the given time" (P2028). Ten bookings at once
on a loaded machine is the shape that runs out that wait, and the same error stopped another
suite's setup under load on 2026-11-03. Nothing maps it to a speakable answer, so it falls through
to the generic sentence.

**Why it matters.** A caller racing for a slot hears "call you back" instead of being offered
another time, and a staff member then rings back about a booking that was never made. At one
clinic that is rare. At M3's target of twenty concurrent calls it is the expected case.

**Re-test it against production's database setup, not only a loaded laptop.** Production now
connects to PostgreSQL on the same server (D-045), with no Supabase pooler. What the hypothesis
is about is the API's own connection pool size against `max_connections` and how long a client
waits for one, so the re-test uses the production pool settings on comparable hardware.

**What must be true before it is done:**

1. The real error is captured: reproduce under load with logging on, with the production pool settings.
2. Either that error is mapped to a sentence a caller can act on ("that time has just gone, shall
   I find another?") and the pool size and `maxWait` are set deliberately, or the cause is shown
   to be something else and fixed there.
3. A test reproduces it deterministically (for example, by holding connections so the wait is
   exhausted), rather than depending on machine load to show it.

---

## R1 Where patient data is held is not written down as a decision

**Due: before a second clinic is onboarded or a hospital group is quoted.**

The original concern was Cloudflare R2's lack of a residency guarantee (D-018). Production has
since moved to the company's own server (D-045), so the database and new files are on a machine
the company controls. Two copies still sit elsewhere:

- **Older files in Backblaze B2**, region `eu-central-003`, kept while the read fallback is on
  (ADR-0002). They are deleted only after migration is verified and the agreed retention ends.
- **The off-server backup copy** in a drive folder (`docs/operations/backup-and-restore.md`),
  whose provider and region are not recorded here.

**What must be true before it is done:** the owner writes down, as a decision, where patient data
and its backups may be held (for DPDP), names the drive folder's provider and region, and sets a
date for turning off the B2 fallback and deleting the B2 copies.

---

## CF1 The pre-CallFlow forwarding tables are still in the schema

**Due: before a second clinic.**

D-034 replaced the pairing-code flow and its forwarding schedules with sign-in and AI hours. The
code that read `pairing_codes`, `forwarding_schedules` and `forwarding_events` is gone, but the
tables and their RLS policies are still there, because a migration that drops tables is not
additive and needs its own review.

**What must be true before it is done:** a reviewed migration drops the three tables, after checking production holds no rows that matter, and
`tests/tenant-isolation.test.ts` loses their entries in the same change.

---

## CF2 The per-SIM `ai_hours` table is still in the schema

**Due: before a second clinic.**

D-042 made AI hours the clinic's, in `clinic_ai_hours`. Nothing reads or writes the per-SIM
`ai_hours` rows any more, but the table, its RLS policy and the `AiHours` model are still there,
because a migration that drops a table is not additive and needs its own review.

**What must be true before it is done:** a reviewed migration drops `ai_hours`, after the clinic
has set its hours on the AI hours tab, the `AiHours` model and its relations leave the Prisma
schema, and `tests/tenant-isolation.test.ts`, `src/db/tenant-models.ts` and the test fixtures lose
their entries in the same change.

---

## B1 No restore from the backups has been recorded

**Due: now, and monthly after (`docs/operations/backup-and-restore.md`).**

Production is backed up daily, encrypted, kept for one month, on the server and in a separate
drive folder (D-045). The database, the files and the server-side backup are all on one machine,
so the drive folder's copy is the one that has to work. Nothing records that a restore from it
has ever been done.

**Why it matters.** A backup nobody has restored is a hypothesis. The usual ways it fails are only
found by restoring: a dump that is incomplete, an encryption key that lived only on the lost
server, or a backup that leaves out the stored files.

**What must be true before it is done:** the newest copy in the drive folder is restored on another
machine into a scratch database (and, if the files are backed up, into a scratch storage
directory), the dashboard is checked against it, and the date and outcome are written into
`backup-and-restore.md`. Then its STATUS banner comes down.

---

## S1 Whether Sarvam's interactions list tells an unknown call apart

**Due: the first Sarvam session with credentials, before `NOT_FOUND` is treated as evidence of
anything (`docs/operations/first-real-call.md`, step 12).**

Call verification (D-006, amended 2026-11-04) looks each webhook's interaction up in Sarvam's
interactions list and marks the call `VERIFIED` or `NOT_FOUND`. That rests on an assumption
`docs/sarvam-contract.md` section 7 marks UNCONFIRMED: that a known interaction appears once the
60-second cache has passed, and that an id Sarvam does not have is simply absent.

**Why it was deferred.** Only a session with real Sarvam credentials can answer it, and none has
run. Until it does, a `NOT_FOUND` is a reason to look, not proof of forgery.

**What must be true before it is done:** step 12 of the first-real-call runbook has run. Look up
the real test call's id and a made-up one after the cache has passed, record exactly what comes
back for each, how long the real call took to appear, and whether `filter_conditions` can look an
id up directly. Then replace UNCONFIRMED in section 7 with what was observed, and change the
verification job if the assumption was wrong.

---

## S2 Four Sarvam behaviours the design rests on are undocumented

**Due: answered at the first real call, and settled before a second clinic.**

`docs/sarvam-contract.md` writes only what Sarvam documents as fact and marks the rest UNKNOWN.
Four of the questions in its section 9 change the design rather than the wording, and
`docs/operations/first-real-call.md` lists them as the ones the first call must answer:

1. Is a webhook signed, and do the published source addresses (`4.213.167.70`,
   `35.154.84.150`) apply to webhooks? This decides whether D-006 can verify a signature instead
   of relying on a path secret and an allow-list.
2. Are webhook deliveries retried, and what counts as a success? This decides whether a missed
   delivery is lost or recovered, and how hard the catch-up job has to work.
3. What exactly does an API tool send, and what does it do on a timeout or a non-2xx answer?
   D-022's "almost always 200" assumes the agent treats an error as silence. It is also where
   D-022's open question lives: whether a tool can send a custom `Authorization` header at all.
4. Can a tool receive the dialled number or the deployment metadata? This decides whether one
   shared agent is possible instead of one per clinic (D-004).

**Why they were deferred.** They are Sarvam's to answer, and each is hidden behind the
`VoiceProvider` adapter and a design that works without the answer, so the pilot is not blocked.

**What must be true before it is done:** each has an answer from Sarvam or an observation from a
real call, written into `sarvam-contract.md` in place of UNKNOWN, and any decision it changes
(D-004, D-006, D-022) amended as a new decision.

---

## P1 The built screens have not been reviewed against the prototype

**Due: before the dashboard is shown to a second clinic.**

`docs/features/clinic-dashboard.md` makes the prototype the specification and captures every
built screen beside it in `docs/prototype/built/`. The Feature 3 review was trimmed to five
sections, and comparing the built screens with the prototype was one of the parts cut, so no
independent session has compared them.

**Why it was deferred.** The review's time went on the voice path, where a defect reaches a
patient on the telephone. A screen that differs from the prototype is visible to the clinic and
recoverable. The deviations the clinic asked for on 2026-11-03 are already recorded, with
reasons, in the dashboard document.

**What must be true before it is done:** a fresh session compares each captured screen with its
prototype at the three widths, confirms every difference is either listed in the deviation
tables with a reason or fixed, and records the result in the dashboard document.

---

## F3R What the trimmed Feature 3 review did not cover

**Due: before go-live.**

Beyond the prototype comparison (P1), `docs/FEATURE-3-REVIEW.md` lists what it did not review at
all: the analytics overview, the call history API and its presigned recording URLs, the patients
and appointments endpoints other than booking, the agenda, permissions and the masking of
platform reads beyond the voice agent's token, the performance of the tool endpoints against the
p95 under 400 ms target, and the real Sarvam adapter against a real account. It also lists what
it could not verify, including pg-boss job failure records, which could carry a Prisma error's
query arguments into `pgboss.job.output`.

**Why it was deferred.** The brief was cut to five sections to finish the review in one session.

**What must be true before it is done:** each area has had an independent review, or its absence
is accepted in writing for the pilot. The pg-boss failure record and the p95 measurement are the
two that most need doing before real calls, because one could store patient data where nothing
reads it and the other is M3's gate.

---

## F2M Feature 2 Minor findings left open

**Due: before a second clinic.**

`docs/FEATURE-2-REVIEW.md`, section "Status, 2026-11-04", lists the Minor findings not fixed with
the Important ones: names that differ only in spacing, case-variant service names, no pre-check
in `003_pilot_clinic.sql` for existing duplicate names, an unknown prompt version answering 409
instead of 400, an FAQ schema allowing a body larger than `BODY_LIMIT`, non-canonical time zones,
duplicate languages, clearing the profile's contact phone leaving the clinic line, the bootstrap
not printing the database it writes to, and `db:check-policies` checking a policy's name rather
than its predicate.

**Why they were deferred.** None changes what is stored about the pilot clinic or what its
operator is told in a way that matters with one clinic. Each is small.

**What must be true before it is done:** each is fixed with a test, or recorded as accepted with
its reason. The last one matters most, because `db:check-policies` is the only isolation check
that runs against a deployed database.

---

## H1 The change history: how long it is kept, erasure, and the super admin screen

**Due: before a second clinic, and before any patient asks for their data to be erased.**

D-041 keeps every change with its old and new values in `history.data_changes`. Three things
were left for later:

- **Retention.** Nothing is deleted. The clinic has to decide how long the history is kept
  (medical records are commonly kept for at least 3 years in India), and a job then removes
  older rows.
- **Erasure.** When a patient's data must be erased, their old values in the history must go
  too, or the erasure is incomplete. The erasure path does not exist yet, for the patient tables
  or for this one.
- **A screen for the super admin.** The clinic owner has one since D-044 (the Activity log,
  through `history.clinic_changes`, which answers only under a tenant scope). The admin console
  still has none: it needs its own function that checks platform scope, and every read of it
  must itself be audited.

**What must be true before it is done:** a retention period agreed in writing and enforced by a
job, erasure covering the history, and the screen reading it with each read audited.

---

## A1 A clinic id that does not exist answers 500 to the platform team

**Due: with the next change to `db/tenant-client.ts`.**

Every `/organisations/:id` endpoint should answer 404 for an id no clinic has. For a platform role
it answers 500. `asOrganisationSystem` records the use of its scope before anything is read, that
audit row names the organisation, and the foreign key on `audit_logs.organisation_id` refuses it.
The service's own not-found check is never reached. A clinic role is not affected.

**Why it was deferred.** It is in the tenancy layer, which is changed only with approval, and it
takes a mistyped address to see it, because clinics are never deleted. Nothing is exposed by it.

**What must be true before it is done:** an unknown id answers 404 to a platform role on every
one of these endpoints, with a test, and a platform read of a real clinic is still recorded.
