Production hosting amendment: since December 2026 production runs entirely on the company's own
server: the API, both dashboards, PostgreSQL and every stored file. This is recorded as D-045,
which supersedes the hosting parts of D-018, D-019 and D-020. The media move itself is
[ADR-0002](architecture/adr-0002-local-media-storage.md) with its
[deployment runbook](operations/local-storage.md).

Read this before planning or writing anything. These are settled choices, not suggestions:
a change that contradicts one is a change to the decision, which goes through the person
who owns the ticket, not through code review.

Each entry is the decision and one line of why. Where the code does not yet match, the
entry says so rather than pretending.

---

## D-001 Work feature by feature, not layer by layer

One feature is taken from requirement to working endpoint with tests before the next one
starts: schema, service, route, permissions, audit and tests land together in the same
change.

**Why:** a layer finished across ten features is ten features with no proof any of them
work, and the integration defects all arrive at once, at the end.

---

## D-002 The refresh token lives in an httpOnly cookie; the access token lives in memory only

The refresh token is set as `httpOnly`, `Secure`, `SameSite=Strict`, scoped to
`/api/v1/auth`. The access token is returned in the response body and held in a JavaScript
variable. Neither goes in `localStorage`, `sessionStorage`, IndexedDB or a non-httpOnly
cookie, ever.

**Why:** an injected script can read anything in browser storage, so a token that is
readable by JavaScript is a token that leaves with the first XSS.

**Why `Strict` is free here:** SameSite is evaluated on the registrable domain, not the
origin. The dashboard, the admin console and the API deploy as subdomains of one domain, so
they are same-site despite being different origins, and the cookie is only ever needed by a
same-site `fetch` to the refresh endpoint, never by a top-level navigation. `Lax` relaxes
exactly the case this cookie does not use, so it gave away protection for nothing.

**Moving the dashboard to a different registrable domain is a NEW decision, not an edit to
this one.** It would make the two cross-site, and then neither `Strict` nor `Lax` sends the
cookie on a `fetch`: only `SameSite=None` works cross-site, which is a materially weaker
position and needs deciding on its own terms rather than being absorbed as a tweak here.

---

## D-003 New users get a temporary password until an email provider exists

An admin creates the user with a one-time password handed over out of band, and
`mustChangePassword` forces a change on first sign-in. No invite link, no reset email, no
token-by-email flow is built until a provider is chosen and approved.

**Why:** every email-based flow needs a deliverable, monitored provider, and building one
against a provider that does not exist yet means building it twice.

**AMENDED 2026-12-31, for the ClinicAI team only, with the product owner.** The mailbox of D-048
exists, so a person added on the Team page is emailed their temporary password, and so is an
internal admin given a new one. Once it is emailed it is not shown to anybody, the super admin
included. If there is no mailbox, or the email fails, the person is still added and the password is
shown once, as before. The first sign-in still replaces it. It is sent after the change is saved,
and neither the address nor the password is logged. There is still no reset link and no invite
link. **A clinic's owner is not emailed:** their password is still shown once and handed over.

**The super admin is emailed too,** each time, saying who was added or given a new password from
their account, without the password. It is sent even when the first email fails, so a super admin
whose login is used by somebody else finds out. It is a notice after the fact, not a second step
before it.

**The risk accepted:** the email holds a working password until that first sign-in, so a mailbox
somebody else can read is a way in until then.

---

## D-004 One Sarvam agent per clinic, with a per-clinic tool secret

Each organisation has its own Sarvam agent, and the tool endpoints authenticate the agent
with a secret issued per clinic, not one shared across the platform.

**Why:** a shared agent or a shared secret makes one clinic's compromise every clinic's
compromise, and the tenant boundary is the thing this product cannot get wrong.

---

## D-005 Phone numbers are bought inside Sarvam

Numbers are provisioned through Sarvam rather than a separate telephony provider, and the
platform stores the mapping from number to organisation and agent.

**Why:** one provider for the number and the agent removes a second integration, a second
contract and a second place for the number-to-clinic mapping to drift.

---

## D-006 Sarvam webhooks are authenticated by the URL secret and the address allow-list, and verified after the fact

**AMENDED 2026-11-04. This is the decision in force.** Until Sarvam publishes a signature
scheme, the control on the webhook is two measures:

- **A long random secret per clinic in the URL path**, stored only as a hash. It resolves the
  clinic. `metadata.clinic_id` in the payload is never used to route.
- **An allow-list of Sarvam's egress addresses, or an explicit decision to run without one.**
  Configuration refuses to start with neither (`SARVAM_WEBHOOK_SOURCE_IPS`, or
  `SARVAM_WEBHOOK_IP_CHECK_DISABLED=true`), and with both. It is a required choice rather
  than a required list because the contract still marks as UNKNOWN whether Sarvam's two
  published addresses are the ones webhooks come from, and a guessed list would refuse every
  real call.

**The payload is validated on the way in and then used as it arrived.** The adapter's schema
checks shape, types and length bounds; a body that fails is answered 200, logged by field path
only, and stored nowhere. A valid body becomes a call and a transcript with no provider call in
front of it, so a call appears as soon as its event is processed.

**Verification is after the fact, not before.** The recording job, which authenticates to
Sarvam for the interaction anyway, looks it up in Sarvam's interactions list and marks the call
`VERIFIED` or `NOT_FOUND`. The clinic dashboard flags `NOT_FOUND` calls and nothing else. "Is
there audio" is a separate fact (`calls.has_recording`), because the recording endpoint's 404
is what a forged call AND a clinic that does not record both get.

**Why it changed.** Re-reading before acting put two provider calls between a finished call and
its appearance in the dashboard, made a call depend on Sarvam's analytics being up at that
moment, and, for a clinic with no app id, either failed open or held real calls back.

**What it costs, stated plainly.** A forged webhook, which needs the clinic's URL secret and,
with the allow-list on, a Sarvam address, now creates a call and a transcript that staff can
read until the recording job flags it, a few minutes later. The flag is the control from then
on, which is why it is shown only for calls Sarvam does not have: a warning on every call would
be ignored. A clinic with no Sarvam app id cannot be verified at all and its calls stay
`UNCHECKED`.

**When Sarvam documents a signature scheme:** verify it on the way in, keep the after-the-fact
lookup, and record that as an amendment here.

**The original decision, 2026-10, kept for the record.** Three measures: the URL secret, the
allow-list, and re-fetching the authoritative record from Sarvam before acting on anything the
payload claimed, on the reasoning that the third was the one that holds because the platform
only ever acted on what it re-read. That ordering is what the amendment above replaces.

---

## D-007 Responses are buffered until the transaction commits, so no route may stream

`tenantMiddleware` collects the handler's bytes and sends them only once `COMMIT` has
resolved. Consequences, binding on every route: no route streams a response, and call
recordings and other large media are served as presigned S3 URLs, never proxied through the
API.

**Why:** ending the transaction on the response's `finish` event put `COMMIT` after the
client already held a 201, so a client that wrote and immediately read back did not see its
own row, and a failed `COMMIT` could not change a response that had gone out.

**The longer-term fix is per-operation transactions**, not a request-wide one, which would
remove the streaming ban. Deferred, not forgotten. Detail in `docs/STACK.md`.

---

## D-008 M1-14 lands before the voice work starts

The `app.platform` escape clause is removed from all 25 row-level security policies and
replaced by a separate `app_platform` database role, before M3 begins.

**Why:** the `OR current_setting('app.platform', true) = 'on'` disjunct makes the whole
policy predicate non-indexable, so every tenant query sequentially scans its table, measured
at 32.1 ms against 2.45 ms for an index-only scan on 50,000 rows, and M3's gate requires
voice tool endpoints at p95 under 400 ms with 20 concurrent calls.

**It is also the security fix:** `app.platform` is a client-settable GUC, so the API's own
database role can grant itself cross-tenant access. The current transaction-local reset
contains that per transaction; it does not remove it.

---

## D-009 Each web application holds its own copy of the shared layer

The clinic dashboard and the admin console are standalone React and Vite projects. Neither
imports a shared user-interface package. The design tokens, the primitives, the session
implementation, the shell and the three auth screens exist twice, once in each application.

**Why:** the two applications are to be separated into their own repositories once
development is finished. A shared package would then have to be published to a registry and
versioned, or extracted under deadline. Holding the copies now makes the split a move of a
directory.

**This supersedes part of the sign-in brief**, which said both applications share one design
system and one auth implementation. They share the design, which is the token files and the
component set, and they no longer share the implementation. That was a deliberate change,
not a drift.

**The cost, stated plainly:** a change to the session, a guard or a primitive has to be
applied twice, and nothing enforces that. The two will diverge. What stops that mattering is
that the shared pieces are small and finished: the session is the whole of this feature, and
after it the two applications grow apart anyway. If they start sharing new behaviour, this
decision should be revisited rather than worked around.

**What stays shared, and must:** `packages/shared` holds the permission matrix, which the API
also imports. Duplicating it would put a second copy of the authorization rules in a web app,
which root `CLAUDE.md` rule 3 forbids. `packages/api-client` holds the session transport,
because the API surface is one contract and M1-03 generates it from one OpenAPI document.

---

## D-010 The admin console requires a platform role, not only a matrix cell

A sidebar item or page in the admin console is reachable when the role is `SUPER_ADMIN` or
`INTERNAL_ADMIN` **and** the matrix permits the resource. The clinic dashboard needs only the
matrix.

**Why:** two of the console's four resources are readable by a `CLINIC_OWNER`. `organisations`
and `phone_voice_mapping` are both `r()` for that role, and the matrix says beside the first
of them that it means the owner's own organisation, which tenant isolation enforces. That is
not access to the platform-wide list of clinics the console shows. Filtering the console's
menu on the cell alone put "Clinics" and "Settings" into a clinic owner's sidebar.

**It is a presentation decision, not a security one.** The API already refuses a clinic
principal every platform-scoped read, so nothing was exposed. What was wrong was the product
offering a door that the server would not open.

**The predicate is defined once**, as `permits` in the console's `app/navigation.ts`, and used
by the menu, the route guard and `useCan`. The bug it fixes was precisely those three
disagreeing: the menu hid the item and the route let it through, so the page was reachable by
typing the path.

---

## D-011 The product is ClinicAI, and the rename went all the way down

The product, the packages, the cookie, the CSRF header, the problem-type URLs and the
development host names all read ClinicAI. `@clinicai/*`, `clinicai_refresh`,
`X-ClinicAI-Csrf`, `https://clinicai.health/problems/...`, `*.clinicai.localhost`.

**This supersedes the sign-in brief**, which said "Product name in the UI: ClinicAI. One
name everywhere, matching the repo, packages and cookie" with the name ClinicAI in place of
an earlier one. The instruction to use one name everywhere is unchanged and is now honoured
literally: there is no second name anywhere in the tree.

**Two identifiers were deliberately left alone, both because renaming them has a data
consequence rather than a cosmetic one.**

`_openhours_sql_migrations` is a table recording which hand-written SQL files have been
applied. Renaming it leaves the new table empty on any existing database, so every SQL file
re-runs. Closing that needs a migration that copies the rows, not a search and replace. It
is invisible to users and to the API, which never reads it.

The `docker-compose.yml` project name is still `openhours`, which scopes the volume holding
a developer's local database. Renaming it points compose at a fresh empty volume. The old
data is not destroyed, but it looks destroyed, and no developer should discover that by
surprise. Both are worth closing deliberately, together, with the volume rename written
down first.

**The prototype directory keeps its own name**, `ClinicFlow Interactive Prototype`. It is a
third-party artefact kept as the design system's provenance and is not product code.

**One thing the rename surfaced:** `prisma/seed.ts` upserts by email but assigns fixed ids,
so changing a seed email on an existing database fails with a primary-key collision rather
than updating the row. It only bites a developer who re-seeds across a rename, and the fix
is to upsert by id. Not fixed here, because the database it affects is disposable.

---

## D-012 One Sarvam identifier per clinic, and the platform generates the tool secret

`voice_agents.external_agent_id` is gone, replaced by `sarvam_app_id`. The two named the same
thing, and the per-clinic tool secret (D-004) is minted by the platform, shown exactly once
and stored only as a SHA-256 hash. No endpoint can read it back.

**Why one identifier:** two columns holding one fact, with nothing enforcing that they agree,
drift. The failure mode is a webhook that resolves to no organisation, which is silent until a
patient's call goes nowhere.

**Why the platform generates the secret rather than accepting one:** it is the entire
authentication for the tool endpoints the agent calls. A secret supplied by an operator is as
strong as whoever typed it felt like making it and arrives by whatever channel they chose.
Minted from the CSPRNG and shown once is the same arrangement as a temporary password (D-003),
for the same reason: a secret the platform can read back is a secret an attacker can read back.

**Regenerating is explicit and confirmed**, because a new secret invalidates the one the live
agent is using and takes that clinic's agent off the air until the new value is pasted into
Sarvam. An ordinary save never mints one.

**The drop was safe once and will not be again.** `external_agent_id` was NOT NULL and the
table was empty in every environment, so the migration drops the column. After a real agent is
mapped, the same change would need a copy-then-drop across two migrations.

---

## D-013 A clinic's configuration is five tables, and every field is nullable until collected

Identity and address, booking policy, agent behaviour, telephony consent, and the frequently
asked answers are five tables rather than fifty columns on `organisations`. Opening hours stay
in `clinic_hours` as one row per opening segment. Every field is nullable, and a blank value
submitted by a form is stored as NULL rather than as an empty string.

**Why separate tables:** the sections are collected at different times, by different people,
from different sources. Grouping them means one write touches one section, one audit row names
one section, and one form maps to one row.

**Why nullable, and why blank means not collected:** a clinic is configured over several
conversations, so a half-collected section has to be a storable state. This is not a nicety. An
HTML input has no null, so an uncollected field arrives as `''`, and with the email and phone
validated strictly a clinic whose email nobody had asked for yet could not have its ADDRESS
saved. Whether what has been collected is enough to go live is a separate, advisory question,
answered in one place by `packages/shared/clinic-readiness.ts`.

**A break is the gap between two opening segments and a weekly off is a weekday with none.**
`organisations.opening_hours_collected_at` is what distinguishes a clinic that is closed on
Sunday from one nobody has asked, which row counts alone cannot. The agent is told to state no
hours at all in the second case rather than asserting a closure nobody confirmed. Overnight
hours are refused for now, in the schema and by a CHECK constraint.

---

## D-014 The master prompt is versioned files in the repository, not rows in a table

Each version is a file under `apps/api/src/voice/prompts/`, listed in a registry, and a clinic
stores the version string its Sarvam agent is actually running. Adding a version changes
nothing for a clinic still marked with an older one.

**Why files:** the prompt determines what a machine says to a patient about their healthcare. A
change to it deserves what a change to a permission check gets, which is a diff, an approver and
a commit that says why. A prompt edited through a form by whoever was logged in, with the
previous wording gone, is not reconstructable six months later when a patient says the agent
told them something.

**Why a clinic stores a version:** the platform does not push prompts. A person pastes the
rendered text into Sarvam's console, so the stored version is our record of what was pasted, and
it is how you tell which clinics still owe a re-paste after a prompt change.

**Availability is never rendered into a prompt.** Not which slots are free, not a count, not
today's schedule. A prompt is a snapshot, and an agent answering from a snapshot offers a slot
that was taken an hour ago. Hours, services and policies may be baked in for now because they
change rarely, and `docs/features/pilot-clinic.md` records that this set is expected to shrink
once the tool endpoints exist.

---

## D-015 One data layer: Redux Toolkit and RTK Query, with TanStack Query removed

Server data lives in RTK Query caches. Global client state (the session, user-interface
preferences, filters that cross screens) lives in Redux Toolkit slices. TanStack Query is
removed from the repository, including from the admin console, which had one hook using it.

**Why one and not two:** the clinic dashboard is the first application with enough screens for
the choice to matter, and it arrived with TanStack Query already installed in both web
applications but used by a single hook. Two cache libraries means two invalidation models, two
sets of retry semantics and two answers to "where does this data come from", and every later
feature has to pick. Picking once, now, while the cost of changing is one hook, is cheaper than
picking per feature for a year.

**RTK Query's baseQuery is `packages/api-client`, never `fetch`.** The client holds the
single-flight refresh on 401, the CSRF header and `credentials: 'include'`, and all three were
verified in a real browser in the sign-in feature. A baseQuery that called `fetch` directly
would silently reimplement a session that is already correct, and the failure mode is not a
broken request: it is five parallel queries each triggering a refresh, the refresh token
rotating under them and the user being signed out by their own page load. A test asserts that a
401 inside an RTK Query call produces exactly one refresh and one retry.

**Server data is never copied into a slice.** A slice holding a copy of what a query cache
already holds is a second source of truth with no invalidation, which is the specific bug this
decision exists to prevent.

---

## D-016 M1-14 moves to after the pilot call, which amends D-008

D-008 said the `app.platform` escape clause is removed from all 25 row-level security policies
before the voice work begins. It was not, and the voice work proceeded. This entry records that
as a decision taken with the measurements in view, not as a decision that was skipped.

**Why the risk does not bite at pilot scale:** the 13x penalty in D-008 was measured on 50,000
rows. The pilot is one clinic with a handful of patients, where a sequential scan over a tiny
table costs microseconds, so the non-indexable predicate does not threaten the requirement of
voice tool endpoints at p95 under 400 ms. The self-escalation half of D-008 is not reachable
from outside the API process.

**What it is now gated on, in place of "before M3":** M1-14 lands immediately after the real
call works, and before either a load test or a second clinic. Those two events are precisely
the points at which the reasoning above stops holding: a load test runs against the row counts
where the sequential scan was measured, and a second clinic is where one tenant's compromise
reaching another stops being hypothetical.

**D-008 is not deleted and its reasoning is not weakened.** Both halves of it remain true at
scale. What changed is the ordering, and the condition that replaces it is written in
`docs/BACKLOG.md` as well, because that is where whoever picks the ticket up will look.

---

## D-017 A platform read of one clinic is confined by the application lock, not by convention

`asSystem` is for the paths that have no single organisation: login, resolving a provider
webhook, the clinic list, jobs. A platform role reading ONE clinic's patients or appointments,
which the matrix grants as `read: 'masked'`, runs under a third scope kind,
`platform-organisation`, served by `asOrganisationSystem`.

It is platform scope in the DATABASE, because `app.platform = 'on'` is what lets the query
past row-level security, and tenant scope in the APPLICATION, because the client extension
injects `organisation_id` from the named clinic exactly as it does for a clinic user.

**Why it exists.** The first version of the dashboard's patient and appointment reads used
unbounded `asSystem` and relied on every repository function filtering by organisation itself.
That is a convention, not a control: row-level security is off for those connections, so a
function added in a later feature without the filter returns every clinic's patients, and no
existing test fails. The lock belongs in the one place it cannot be forgotten.

**The repository filters stay**, as a second layer, and the tests say which layer is which.
`tests/platform-scope-isolation.test.ts` drives every repository read under this scope, and
also issues the queries a function that forgot its filter would issue. Deleting the
`platform-organisation` branch from the extension fails six named cases; deleting one
repository function's filter fails none, which is the demonstration that the extension is the
control.

**CORRECTION, 2026-11-03: the organisations module was not covered, and is now.** The two
paragraphs above were true of patients and appointments and were read as true of every path
that touches one clinic. They were not. Clinic configuration (`modules/organisations`: the
sections, services, doctors, a doctor's week and the Sarvam mapping) ran every platform-role
read and write under unbounded `asSystem`, so its confinement was exactly the convention this
decision exists to replace. The Feature 2 review demonstrated it: with one filter removed from
`updateService`, a super admin's PATCH on clinic A's URL renamed clinic B's service, and the
whole database suite stayed green.

Every per-clinic function in that module now runs under `withClinicScope`
(`db/principal-scope.ts`): `asOrganisationSystem` for a platform role, the caller's own tenant
scope for a clinic role, and 404 for a clinic role naming another clinic in the URL.
`tests/organisation-write-confinement.test.ts` is its guard. It fails on the old routing with a
filter removed, and passes on the new routing with the same filter removed, which is the same
demonstration as above. Two paths stay on `asSystem` because they have no single existing
clinic: the clinic list, and clinic create, whose organisation does not exist until the
transaction writes it.

`tests/platform-scope-isolation.test.ts` still covers patients and appointments only. A module
that reads or writes one clinic for a platform role needs its own case there or a file like
the one above. Nothing finds such a module automatically.

**A clinic principal cannot be scoped to another organisation at all.** `withOrganisationScope`
refuses it rather than opening a scope, because reaching that line means an organisation came
from something other than the token.

**What the extension does with each operation, measured rather than assumed.** `findUnique`
needs no rewrite to `findFirst`: Prisma 7 accepts the injected non-unique condition, so a
foreign id answers null and `findUniqueOrThrow` raises not-found. `create`, `createMany` and an
`upsert`'s create half are verified against the scope and refused outright, because organisation
never comes from input. `update`, `updateMany`, `delete` and `deleteMany` are injected, so they
touch nothing. Every one of those is a case in `tests/platform-scope-isolation.test.ts`,
including a check that the other clinic's row was not quietly modified, because a write that
reports nothing and still happens is the failure that matters.

**The `Organisation` model was the one real hole, and it is closed.** It is scoped by its
primary key, so a supplied `where.id` used to pass straight through on the reasoning that
row-level security would answer. That reasoning held only while every cross-tenant read ran
with row-level security ON. This scope sets `app.platform = 'on'`, which switches it off, so
`organisation.findUnique({ where: { id: someoneElse } })` returned the other clinic's name, time
zone and settings. The extension now appends the scoped id to `where.AND`, which answers null
instead: still the "not found" rule 7 asks for, with no error that would itself disclose
whether the row exists.

**CORRECTION, 2026-11-03 (Feature 3 review, I2 and I3): two query shapes were outside it, and
are now refused or confined.** `updateManyAndReturn` was in neither operation list, so it was
passed on with nothing injected, and under this scope it changed and returned another clinic's
row. A nested relation write (`data: { patient: { connect: { id } } } }`) was never looked at,
because the extension sees only the top-level operation, and it linked one clinic's appointment
to another clinic's patient. Now every operation must be in `CONFINED_OPERATIONS` or it is
refused, and a test reads the generated client's operation list so a shape Prisma adds later
fails in the gate rather than in production. Nested relation writes are refused on every
confined scope; write the child row with its own top-level call. The sabotage count quoted
above is also out of date: removing the `platform-organisation` branch now fails sixteen named
cases, not six.

**What the extension still cannot confine: a scalar foreign key.** `data: { patientId: <another
clinic's patient> }` is an ordinary column write, and PostgreSQL checks a foreign key without
row-level security, so it links across clinics on ANY scope. The control today is that every
service resolves such an id inside its own scope first (booking checks the patient is
reachable). The structural fix is composite foreign keys that include `organisation_id`, and it
is owed in `docs/BACKLOG.md`.

**Raw SQL is outside this extension and cannot be made safe by it.** `$queryRaw` and
`$executeRaw` bypass every injection above. There is none on this path, and a test asserts that
by scanning `src/modules`: the only raw statements in the application are the `set_config` calls
that establish a scope and the health probe's `SELECT 1`, neither of which reads a tenant table.
A repository that needs raw SQL on a tenant table has to put `organisation_id` in the statement
itself and say so.

**THIS SCOPE DEPENDS ON `app.platform`, WHICH M1-14 REMOVES.** `asOrganisationSystem` sets
`app.platform = 'on'` so row-level security lets a platform read through, and the extension's
injection is what confines it to one clinic. When M1-14 replaces that GUC with an `app_platform`
database role, this path must switch to that role in the same change, or every platform read of
a clinic returns nothing.

The failure is fail-closed, which is the right direction and also the reason it would not be
noticed quickly: the dashboard would simply show an internal admin an empty patient list. The
tests that catch it are the positive controls in `tests/platform-scope-isolation.test.ts`, which
assert that the clinic actually named is still readable. `docs/BACKLOG.md` carries the same
warning on the M1-14 entry.

---

## D-018 Object storage is Cloudflare R2, and the provider is configuration

**SUPERSEDED IN PART by D-045 (2026-12-16).** Files are now stored on the company server. What
still binds: the provider is configuration, no object is public, files are served only as
short-lived presigned URLs, and keys carry ids rather than names. The rest is kept as history.

Recordings and database dumps live in Cloudflare R2, reached with the S3 API. The provider is
decided by four environment variables, `S3_ENDPOINT`, `AWS_REGION`, `S3_FORCE_PATH_STYLE` and
the credential pair, so moving to AWS S3 or Lightsail object storage is a configuration change
and not a code change. Nothing in `apps/api/src/storage/` names a provider.

**Why R2:** no charge for egress, which is the line item that matters here. A recording is
downloaded by a browser every time somebody reviews a call, and on S3 that traffic is billed
per gigabyte leaving the region.

**OPEN QUESTION, NOT YET DECIDED: whether no data-residency guarantee is acceptable.** It is
recorded here because it has to be visible, and writing it down is not the same as settling it.
The decision belongs to whoever owns the product's commitments to clinics, and until they make
it, this entry describes a choice that is in force rather than one that has been accepted. R2
stays in use meanwhile because the pilot holds one clinic's data and no contract has been
signed that says otherwise. What must not happen is a second clinic being onboarded, or a
hospital group being quoted, while this is still open.

**R2 GIVES NO DATA-RESIDENCY GUARANTEE, AND THIS IS THE COST OF THE CHOICE.** A bucket can be
given a location HINT, which Cloudflare treats as a preference rather than a commitment, and
objects may be stored or cached outside India. The platform holds Indian patients' health data
and recordings of their voices, so if a clinic, a hospital group or an audit asks where that
data physically resides, the honest answer today is "Cloudflare's network, hinted towards Asia,
not contractually in India".

**The alternative, for when that answer is not good enough:** AWS S3 in `ap-south-1`, which is
physically in Mumbai and contractually so. It is a change of four environment variables and a
data migration, with egress charges as the ongoing cost. R2's own jurisdictional restriction
feature, which does pin data to a region, is the other option and is worth pricing before a
second clinic signs.

**Not negotiable regardless of provider:** no object is ever public, recordings are served only
as short-lived presigned URLs and never proxied through the API (D-007), and keys carry ids
rather than names, because a key appears in provider logs and billing exports.

---

## D-019 Supabase free PostgreSQL in Mumbai, through the transaction pooler

**SUPERSEDED by D-045 (2026-12-16).** PostgreSQL now runs on the company server, beside the
API. The isolation reasoning below still applies to any pooler put in front of it. Kept as history.

The database is a Supabase free-tier PostgreSQL project in the Mumbai region, reached through
the transaction-mode pooler rather than a direct connection.

**Why the pooler:** the API runs on a 2 GB Lightsail instance (D-020) and Supabase's free tier
allows few direct connections. Transaction mode hands a server connection back at the end of
each transaction, which suits an application whose every query already runs inside one.

**THE ISOLATION DEPENDS ON THAT BEING TRUE, AND IT IS BEING VERIFIED RATHER THAN ASSUMED.**
Tenant isolation is enforced by `set_config('app.org_id', ..., true)`, which is
TRANSACTION-LOCAL, inside an interactive transaction. Transaction-mode pooling is compatible
with that by definition, because a transaction holds one server connection for its whole life.
What would break it is a pooler that handed the connection to another client mid-transaction,
and the consequence would be silent: a query that reads another clinic's rows with no error
anywhere. So the isolation suite is run against Supabase through the pooler, not only against
local PostgreSQL, and the result is recorded in `docs/STACK.md`.

**What the free tier does not give us, and what follows from it:** no automated backups, no
point-in-time recovery, and a project that is paused after a week of inactivity. The nightly
dump to R2 is therefore the ONLY copy of the database, which is why
`docs/operations/backup-and-restore.md` exists and why the restore is a command rather than a
paragraph.

---

## D-020 The API runs on one AWS Lightsail 2 GB instance in ap-south-1

**SUPERSEDED by D-045 (2026-12-16).** The API now runs on the company server. The cost stated
below (one machine, no redundancy) still holds, and is now larger, because the database and the
files are on the same machine. Kept as history.

A single Lightsail instance in Mumbai, not ECS Fargate, not Kubernetes.

**Why:** the pilot is one clinic. A fixed monthly price, one box to reason about and one SSH
session to debug on is the right shape for that, and `docs/STACK.md`'s ECS plan is for a
platform with more than one tenant on it.

**What it costs, stated plainly:** there is no redundancy. A single instance is a single point
of failure, a reboot is downtime, and a disk that fills takes the API down with it. The
mitigations are that the database and the object store are both off-box, so an instance can be
rebuilt without data loss, and that the backup job streams its dump rather than writing it to
that disk.

**The scaling trigger is a second clinic**, not a load figure: at that point the single box, the
free-tier database and D-016's deferral of M1-14 all stop being defensible together.

---

## D-021 The voice agent is a seventh role in the matrix, and never a user

`VOICE_AGENT` is a role in `packages/shared/permissions.ts` with its own column: appointments
read and write, patients read and write, a read of the clinic's settings and of doctors,
services and hours. Everything else is denied, including recordings, prescriptions,
follow-ups, analytics and the audit trail.

**Why a role rather than a separate capability table:** the matrix is already the one place
the guards, the tests and both menus hang off. A second table would be a second place to look,
and the service layer would still need a principal with a role to reuse the scope and masking
logic. One readable column that says what the agent can and cannot do is worth more than
keeping the list at six.

**It is a principal, not a person, and four controls say so.** Each has a test:

- the Prisma `Role` enum stays at six values, so no user row can store it. A test inserts one
  and asserts PostgreSQL refuses the cast, which is also why no API path can assign it.
- `verifyAccessToken` uses `isUserRole`, so a validly signed token carrying the role is
  refused, with the same error as a token naming a role that does not exist.
- `USER_ROLES` is a TYPE as well as a list, so a map from roles to labels or form fields that
  includes the agent does not compile.
- it belongs to no login audience, and the clinic dashboard's menu returns nothing for a
  non-user role.

**The last one was a real hole.** The dashboard's menu filters on the matrix alone, so the
agent's genuine grants would have shown it five pages. A matrix-derived test accepted that,
which is why that assertion is deliberately not derived from the matrix.

**What this decision could not fix.** `audit_logs.actor_role` IS the database's `role` enum,
so an action by the agent can name its actor in neither `actor_role` nor `actor_user_id`.
Those rows carry `metadata.source` or `metadata.actorSource` instead, which is a naming
convention standing in for a column in a regulated trail. The proper fix is a schema change
and is in `docs/BACKLOG.md`.

**Patient write is a ceiling, not a licence.** The matrix cannot express "create but not
update", and the agent must be able to book for a first-time caller. The control is the
ABSENCE OF AN ENDPOINT: the tool surface exposes a lookup and a create and no way to edit or
delete an existing record.

---

## D-022 The voice tool endpoints answer 200 with a speakable sentence, except twice

`POST /voice/tools/*`, outside `/api/v1`, authenticated by `Authorization: Bearer <per-clinic
secret>` and nothing else. Every answer is `{ ok, message, data }`. `message` is a whole short
sentence, because it is read to a patient.

**Why almost always 200:** an HTTP error reaches a patient as silence or as a crash
mid-sentence. A refused booking, an unidentifiable doctor or a slot taken a second ago is a
thing to say, not a status code.

**The two exceptions, and why each earns one:**

- **401** when the secret does not authenticate. That is a misconfigured deployment or
  somebody probing. Neither is a thing to tell a caller, and a 200 would hide both from
  whoever is watching the service.
- **429** when a clinic exceeds its limit, so the provider can back off rather than being
  told everything is fine.

A 5xx is never returned: an unexpected failure becomes a neutral sentence and a logged error,
because the call is still in progress.

**Not under `/api/v1`**, per `sarvam-voice-integration`. It is a provider surface with its own
authentication, and the shared prefix would imply that a session reaches it.

**The rate limit is keyed on the clinic, never on the address.** Sarvam calls from a handful
of fixed addresses, so an address bucket would throttle every clinic at once. 600 per clinic
per minute, with a 3,000-per-address backstop ahead of authentication, both configurable. The
arithmetic is in `voice/tools.routes.ts`.

**The bearer header is our contract and Sarvam's half is unconfirmed.** Whether their API tool
can send a custom `Authorization` header is an open question in `docs/sarvam-contract.md`.
If it cannot, the fallback is the webhook's arrangement, the secret in the URL path (D-006),
which is a change in one function.

## D-023 The estimated revenue figure is hidden for the pilot

**Amended 2026-12-03.** The dashboard shows AI Revenue from current bill lines on completed
appointments booked by the voice agent. It uses the appointment date in the clinic's timezone,
counts a rescheduled appointment only if that visit was completed and billed, and uses no amount
for appointments without a bill. Today is the default. Week starts on Monday, Month starts on
the first, and Total covers all recorded billed AI visits. The estimate below remains retired.

Decided 2026-11-03, at the Feature 3 review. The Overview's "Estimated Revenue Impact" card is
removed, and the overview endpoint no longer returns a revenue figure at all, rather than
returning one that no screen shows.

**Why it is hidden:** no decision in this repository ever agreed its formula. What was built
summed the listed price of every appointment the AI receptionist booked, and that number
counts cancelled and no-show bookings, read through to today's service price, and is the
most disputable figure on the first screen a clinic owner sees. Nothing in the pilot needs it
to prove anything.

**What must be settled before it returns:**

- **Which statuses count.** Whether a cancelled or no-show booking is revenue, and whether a
  booking still awaiting confirmation is.
- **Booking date or visit date.** Whether a figure for "last 7 days" means bookings made in
  those days or visits that took place in them.
- **How reschedules are handled.** A reschedule writes a new appointment that inherits the
  original's source. The figure must count the visit once, at one price, whoever moved it.
- **Which price.** The price stored on the appointment when it was booked (below), never the
  service's price today.

**Kept now although the card is hidden: the price at booking time.** `appointments.price_minor`
(migration `20261103160000_appointment_price`) stores the service's listed price when the
appointment is booked. A move to another time keeps it, because it is the same visit; a change
of service takes that service's price at the time. It costs nothing to keep, it cannot be
recovered later, and without it any future figure silently rewrites history whenever a price
changes. Appointments booked before the column existed have none, and are not back-filled,
because back-filling today's price is exactly that rewrite.

**Fixed now although the card is hidden: AI Bookings no longer counts reschedules.** The same
inheritance made a moved AI booking count twice on the AI Bookings card, which stays visible,
and credited the agent with reschedules a receptionist made. A row created by a reschedule is
no longer counted as a booking (`isAiBooking` in `modules/analytics`).

---

## What no automated test currently covers

**That the refresh cookie is actually sent: NOW VERIFIED.** This was the open item here and it
is closed. On 2026-10-29 both Playwright suites ran green against a throwaway PostgreSQL
container with the real migrations, the real row-level-security SQL and a provisioned clinic:
8 of 8 in the clinic dashboard, 4 of 4 in the admin console. A real browser was observed
setting the cookie `httpOnly`, `Secure`, `SameSite=Strict`, path `/api/v1/auth`; attaching it
to a same-site fetch from a sibling subdomain; and restoring a session after a reload had
destroyed the in-memory access token. D-002 is now correct by execution, not only by
reasoning.

**The run found a defect nothing else could have.** `clear()` in the auth provider was guarded
by a `live` ref whose effect had only a cleanup function. React's StrictMode runs an effect,
then its cleanup, then the effect again, so the first teardown set the ref to false and nothing
set it back: `clear()` became a permanent no-op in development. Signing out revoked the session
on the server, logged `revoked: 1`, returned 204, and left the user sitting in the dashboard
with the button spinning. The same no-op swallowed the sign-out that must follow a password
change. jsdom could not catch it, because the component suite does not render through
StrictMode, and the API suite could not, because the server did its half correctly. **That is
the argument for keeping the browser tests**: they are the only layer that exercises the two
halves together, so run them after any change to the session.

They remain outside `pnpm check`, because they need the API, a database and a provisioned
clinic, and a gate leg that cannot run on a clean checkout is one that gets skipped. Run them
with `pnpm e2e` from an application directory. The runbook is in `docs/features/sign-in.md`,
and it now works, which it did not before: nothing in the repository loaded `.env`, so every
command in it failed on a fresh shell.

**That a demoted user loses access immediately.** They do not. A role change takes effect at
the next refresh, so a demoted user keeps their previous access for up to the access-token
lifetime of 15 minutes. This is accepted, and recorded here as well as in
`docs/features/sign-in.md` so it is not rediscovered as a defect.

---

## D-024 A visit is closed with its prescription, and any clinic role may record it

Decided 2026-11-24 with the clinic, for the pilot.

**What:** an appointment becomes COMPLETED only through "Mark as visited", which needs the
prescription and takes an optional follow-up date. The general status endpoint no longer
accepts COMPLETED. The prescription is a **photo or PDF** of what the doctor wrote (JPEG, PNG
or PDF, up to 10 MB, the type checked from the file's own bytes), not typed items. Every
clinic role (Owner, Manager, Doctor, Staff) may read and record prescriptions; a Doctor stays
confined to their own patients. Platform roles and the voice agent still may not.

**Why:** the doctor writes on paper and the front desk closes the visit, so a doctor-only grant,
which the roadmap's M6 gate assumed, would leave the clinic unable to close a visit at all.
Uploading the photo records what the doctor prescribed; it is not a prescribing act, so rule 9
(the agent never prescribes) and the clinical boundary are unchanged.

**What it changes elsewhere:** the M6 gate line "Prescriptions: only Doctor creates and edits;
Owner reads; Staff and Manager get 403" no longer holds and is superseded by this entry. Typed
prescription items (`prescription_items`) stay in the schema for a later version.

**How the file is stored:** a private object at `prescriptions/<organisation>/<prescription>`
in the recordings bucket, served only as a five-minute presigned URL (D-007, D-018). The upload
is read by the API and written to storage BETWEEN two database transactions, never inside one,
so a slow upload never holds a database connection.

## D-025 On a call, a booking is found by the number and picked by its day and time

Decided 2026-11-25 with the clinic, for the pilot (option A).

**What:** the voice agent finds bookings by the caller's own line, and picks one by its **day
and time**, never by a name alone. `lookup_patient` reads back the bookings of the record the
name matches. When the name matches nobody, matches several, is only a first name that several
records share, or matches a record with nothing booked, it reads back the days and times of
**every upcoming booking on that number**, and asks which one. Names are never read out.
`reschedule` and `cancel` take `currentDate` and `currentTime`, the day and time of the booking
being changed, and act only when exactly one booking on the line is left after them. The name
only breaks a tie the day and time leave.

**Why:** a family shares one phone, so `patients.phone` stays non-unique, and speech
recognition gets names wrong ("Sochitra" for Sojitra) while it hears "Thursday at 11" reliably.
On 2026-11-25 a caller who said only "Rohit" was matched to a record with nothing booked and
told there was no appointment, while two records on the same number held their bookings. The
model never sees appointment ids (Sarvam passes it only the tool message), so it cannot point
at a booking any other way.

**What it discloses, accepted:** whoever holds the phone hears that someone on this number has
a booking on a given day and time, though not who. The clinic accepted this: on a shared family
phone the caller is usually asking about one of those bookings. Option B, reading back only
the named record's bookings, was declined because it fails exactly the way the "Rohit" call did.

**Unchanged:** only the caller's own line is ever searched, never a number they speak. A line
with nothing booked, or an `appointmentId` that is not one of its bookings, is answered with a
call back. An `appointmentId` that is not a uuid is treated as absent, since the model only
ever invents one. The prompt that sends `currentDate` is v7.

**Amended 2026-12-07, approved by the clinic.** `lookup_patient` now also returns the matched
patient's stored name as `data.fullName`, added beside the existing fields, which are unchanged.
It is set only when exactly one record on the caller's own line matches. When the line holds
several records and the name settles none of them, when nobody matches, and when there is no
caller line, it is `null`, so a family's line still never yields a list of who is on it. The
spoken `message` still never says a name. What this discloses, accepted: whoever holds the phone
can learn the stored name of a record on that line, if the agent repeats it or if one record is
the line's only one. Whether Sarvam passes `data` to the model at all is still to be confirmed
(`docs/sarvam-contract.md`), and no prompt version uses the field yet.

**Amended again 2026-12-07, approved by the clinic.** `lookup_patient` also returns
`data.patientContext`, a short summary of the same one matched record for the agent at the start
of a call: the stored name, how many visits it has completed, the last one's service and day, and
its own upcoming bookings with their services. It is `""`, never `null`, whenever `fullName` is
`null`. Each item of `data.upcoming` gains `service`, set for the matched record's own bookings
and `null` for any other booking on the line, so a family's line still never says what another
person on it is booked for. Only those columns are read for it, so it cannot carry a note,
prescription, report, charge, address or other number. What this discloses, accepted: whoever
holds the phone, and Sarvam's model if `data` reaches it, can learn that record's visit count,
last visit and the services it is booked for, and a service's name can be health information.
The lookup also logs one line with its outcome and timing and no number in any form, masked or
not (rule 4). The same two open points stand: whether Sarvam passes `data` to the model, and no
prompt version reads these fields yet.

**Amended a third time 2026-12-11, approved by the clinic.** `data.patientContext` also names the
doctor of the last completed visit and of each of the record's own upcoming bookings ("Last visit:
Cardiac consultation on Friday 11 December with Dr Vinay Rao"), so a caller who asks for "my
previous doctor" can be booked with them without being asked. The per-booking `data.upcoming`
list does not gain the doctor, so a family's line still learns nothing new about another person on
it. What this discloses, accepted: the doctor a patient sees, which in a single-specialty clinic
says little beyond what the visit already does.

Each of those upcoming bookings also says whether reception has confirmed it ("(awaiting the
clinic's confirmation)" or "(confirmed)"), so a caller asking for a new appointment while one is
still waiting is told about that one first, instead of being offered times for a second
(client feedback, 2026-12-11). Only the record's own bookings carry it.

**Amended 2026-12-21, approved by the clinic after real calls.** A caller on a number shared by
several records was treated as a stranger: nothing was handed over, so the agent greeted nobody
and booked a new patient. `lookup_patient` now gives the agent the names on the caller's own
line when it holds two to four records and none is chosen, in its `message` and as
`data.patientContext` ("Patients registered on this number: ..."), so the agent can ask which
of them the call is about and then look that one up by name. Only the names: no visit, count,
service or booking of anybody is added, and `fullName` stays `null` until one record is matched.
A line with five or more records is still never read out, because the imported register has
numbers shared by up to nine unrelated patients (a relative's or a staff member's number).
What this discloses, accepted: whoever calls from that number hears the names of the patients
registered on it. This replaces "a family's line still never yields a list of who is on it".

## D-026 Patients per slot is enforced by the server, and the desk may book any time

Decided 2026-11-30 with the clinic, for the pilot. Supersedes the database's no-overlap rule
(`appointments_no_overlap`) and the cap of one patient per slot (Feature 3 review, I5).

**What:**

- **Patients per slot works, up to 10.** A doctor may hold as many live appointments (SCHEDULED
  or CONFIRMED) overlapping one time as the clinic's `max_per_slot` allows, 1 when it is not
  set. The slot engine offers a time while fewer than that overlap it, so the voice agent and
  the desk's slot list both follow it.
- **The desk may book any time.** A booking made from the dashboard (source DASHBOARD) may start
  at any minute, off the slot grid, in the past on any date, and over a full slot. This is how
  the clinic records a walk-in seen now, or a patient already seen in an emergency. Nothing
  marks these apart: the source already says AI or desk.
- **The voice agent is unchanged in kind.** It books only times the slot engine offers: on the
  grid, in the future, within the notice and advance limits, and within patients per slot.

**Why:** a clinic sees walk-ins and emergencies, and a doctor may see several patients in one
slot. The no-overlap rule could only say "one at a time", so it refused the second patient a
clinic set "two per slot" for, and it refused a walk-in at 1:16 because of a 1:30 booking.

**How double booking stays safe without the constraint:** an exclusion constraint can express
only a capacity of one. It is replaced by a check inside the booking transaction:

1. The transaction takes a lock on the doctor (`pg_advisory_xact_lock`, keyed on the doctor's
   id), so two bookings for one doctor are decided one after the other, never both against the
   same count. It is released when the transaction ends.
2. It counts the live appointments for that doctor overlapping the new one's time, with the
   same `[)` rule as before, so 09:00 to 09:30 and 09:30 to 10:00 still do not collide.
3. A voice-agent booking is refused when the count has reached patients per slot. A desk
   booking is not counted against it.

The same applies to a reschedule, whose new time is checked the same way. A test runs ten
concurrent agent bookings into a slot with room for four and requires exactly four.

**The migration, and the rule it bends:** the constraint is dropped by a new hand-written file,
`prisma/sql/005_appointments_capacity.sql` (`001` is applied and is not edited). Dropping is not
additive, which the database rules ask for. It is accepted here because the code that relies on
the constraint and the code that replaces it ship together, the pilot runs one API instance (D-020), so
there is no window where old code runs without the constraint, and the advisory lock is in
place before the constraint goes. Like every migration it is reviewed by a second person.

**Unchanged:**

- Cancelling a booking still frees its place.
- An idempotency key still makes a retried booking one booking (project rule 8).
- A doctor's working hours and time off still bound what the slot engine offers. The desk may
  book outside them only by choosing a time directly.

## D-027 A booking the desk makes is confirmed as it is made

Decided 2026-11-30 with the clinic, for the pilot.

**What:** an appointment booked from the dashboard (source DASHBOARD) is created CONFIRMED. One
the voice agent books is created SCHEDULED, as before, and waits for the desk to confirm it.

**Why:** staff book with the patient on the phone or at the counter, so the time is agreed as it
is booked, and a second "confirm" step was a click with nothing behind it. The agent's bookings
are the ones nobody at the clinic has spoken to, which is what the overview's "Awaiting
confirmation" is for, and now all it lists.

**Unchanged:** a reschedule keeps the status of the booking it replaces. Bookings the desk made
before this change and left SCHEDULED stay so until someone confirms them; nothing is rewritten.

## D-028 A patient's previous reports are kept as a prescription file is

Decided 2026-11-30 with the clinic, for the pilot.

**What:** a patient may have previous medical reports attached: photos or PDFs of earlier test
results and records the patient brings. They can be added when the patient is registered or later
from the profile. Each file is a JPEG, PNG or PDF of up to 10 MB, the type checked from the
file's own bytes, up to five chosen at a time and each uploaded as its own request. The original
file name is not stored, because it often carries the patient's name.

**Who:** governed by the `prescriptions` permission, so every clinic role may add and read them and
a Doctor only for patients they have an appointment with. Platform roles and the voice agent may
not. No new row in the matrix.

**How the file is stored:** as D-024 stores a prescription. A private object at
`patient-reports/<organisation>/<report>` in the recordings bucket, served only as a five-minute
presigned URL, uploaded BETWEEN two database transactions. Each upload, each list and each file
link is audited with ids, format and size only.

**Why:** the clinic wanted the reports with the record, and the prescription upload already solved
every hard part of it (file checks, storage, access). A second arrangement for the same kind of
file would be two things to keep secure.

**Also decided:** a new patient is no longer asked for a contact number. The field stays on the
edit form, and the API and the column are unchanged.

**Unchanged:** reports are never read, summarised or acted on by the voice agent (rule 9), and
nothing about a report's contents is stored outside the file.

## D-029 Reports are the owner's, built on the server, and work with or without storage

Decided 2026-11-30 with the clinic, for the pilot.

**What:** a Reports page produces a patients, appointments or call logs report over a range of
clinic-local days (both ends included, at most 366 days, at most 5,000 rows, past which the
report says it was cut short). It is shown as a preview and downloaded as a PDF. The API writes
every cell, in the clinic's time zone, and the preview and the PDF are drawn from that one
document, so the file never says something the screen did not.

**Who:** a new `reports` resource, read by the CLINIC_OWNER only. The clinic is moving to one
owner login shared with the front desk, and a report names patients and leaves the platform as a
file, so no other role and no platform role reads one. The preview and the export are each
audited (`report.generated`, `report.exported`) with the report type, the period and the row
count, never a value from a row.

**First visit or follow-up:** a patient's earliest appointment that was not cancelled, at any
time, is their first visit, and every one after it a follow-up. A cancelled booking before it,
or for a patient with nothing else, is still a first visit, because they have not been seen.

**How the PDF is delivered:** built on the server with pdfkit, whole in memory, never streamed
(D-007). `REPORT_PDF_DELIVERY=storage` puts it in the recordings bucket under
`reports/<organisation>/<id>.pdf` and returns a presigned URL, as D-007 wants for large files.
The default, `inline`, returns the file in the response, so reports work on a machine with no
object storage. Switching is configuration only.

**Excel export (added 2026-12-16, at the clinic's request):** the same report also downloads as
an `.xlsx` workbook from `GET /api/v1/reports/:type/xlsx`, drawn from the same document, under
the same permission and the same `report.exported` audit action, whose metadata now also says
which `format` left (`pdf` or `xlsx`). The preview and the PDF put related values in one cell (a
time under its date, a phone under its name). The workbook gives every value a column of its own
with its own heading, and the appointments report's doctor headings become a Doctor column,
because a spreadsheet is sorted and filtered by column. The PDF and the preview are unchanged.
Counts and amounts are written as numbers so they can be added up. Text is written as text,
never as a formula. Delivery follows `REPORT_PDF_DELIVERY` exactly as the PDF does, with the key
ending in `.xlsx`. It uses `exceljs`, already a dependency for D-030.

**"Booked by" on the appointments report (added 2026-12-30, at the product owner's request):**
everyone, the AI receptionist or the clinic desk, as `?bookedBy=VOICE_AGENT` or `DASHBOARD`. The
rows, the cards, the PDF and the workbook all hold only those appointments. The report's title says
so on every page and the file name carries it, because a file that has left the platform must not be
read as every appointment. An appointment the agent booked and the desk later moved stays the
agent's, as the "Booking details" column shows it. The other two reports refuse the filter.

**Why:** the clinic asked for exportable reports; storage is not settled for every environment,
and a feature that only works once it is would not work today.

## D-030 Patients are imported from an Excel file, checked before they are added

Decided 2026-11-30 with the clinic, for the pilot.

**What:** the Patients page imports patients from an `.xlsx` workbook with the same fields as the
Add Patient form (Full name and Phone required; Date of birth, Sex, Email, Contact number and Notes
optional). Columns are found by their heading (its first line only), ignoring case, spacing and a
trailing `*`, with common other names accepted (Name, Mobile, DOB, Gender). The heading row is the
first of the top 20 rows that names both required columns, and only rows below it are read. A
template is offered for download: one sheet with as little to read as possible, because the people
filling it in will not read a paragraph. Row 1 is one line of guidance, row 2 the headings with an
example under each, a short tip shows when a cell is clicked, and a row turns red when the name or
phone is missing and yellow when it repeats an earlier row. Changed 2026-12-03 at the clinic's
request: the template used to carry its instructions on a separate sheet, and a file made from it
still imports. Up to 1,000 patients and 2 MB per file; only the first sheet
is read; the older `.xls` format is not.

**How:** every row goes through the shared `patientSchema`, the form's own rules, and every new
patient is created by the same `createWithin` the form uses, so each is audited as one typed in.
The import runs twice: a dry run that writes nothing and reports by row number what would be added,
skipped or refused, then the import itself, which repeats every check on the file sent again and
creates the new patients in one transaction. An import is audited with counts only.

**Duplicates:** a row with the same phone AND the same name (ignoring case and spacing) as a patient
already registered, or as an earlier row of the file, is skipped. The same phone with a different
name is added, because families share a number (as the patient phone index already allows).

**Who:** governed by `patients:write`, as adding a patient is.

**Errors never echo the file:** a problem names the row and the column, never what was in the cell.

**Also decided:** the patient directory's number column is headed Phone rather than Contact.

**Dependency:** exceljs, pinned at 4.4.0, reads and writes the workbook on the API.

**Amended 2026-12-18: the import's transaction has its own time limit of 60 seconds.** Every
other transaction keeps Prisma's default of 5 seconds. A full file of 1,000 patients took 5,002 ms
and the default rolled it back whole with a 500, because every patient goes through `createWithin`,
a few thousand statements in all. The limit is passed only by the import (`withTenant` and
`asOrganisationSystem` take it as an option) and is safe because the work is capped by the file's
own 1,000 rows. The import also reads the clinic's date once per file instead of once per row. One
transaction per file, all or nothing, and one audited `createWithin` per patient are unchanged.

## D-031 A visit is billed when it is closed: its services, an amount where needed, and how it was paid

Decided 2026-12-01 with the clinic, for the pilot.

**What:** "Mark as visited" carries the visit's bill. The service it was booked for is already on
it, other services (a check-up, a report) can be added, and a service whose price is decided at
the visit (medicines) takes an amount the desk enters. A total is shown, and how the visit was paid
is recorded: Cash, UPI or Card. A closed visit's bill shows in the appointment drawer and its total
in the appointment list, and can be corrected later from the drawer.

**Services gain two flags.** `bookable` decides whether a service can be booked, at the desk or by
the voice agent. One that is not appears only when a visit is closed. `price_at_visit` means there
is no fixed price, and the database refuses a service that has both. The service form's old "Bookable"
checkbox, which set `active`, is now labelled "Active", and "Bookable" is the new flag. Existing
services stay bookable with a fixed price.

**The server prices every fixed line.** A fixed-price service is charged at the service's price,
and the booked service at the price quoted when it was booked (`appointments.price_minor`), so a
browser cannot charge a different amount. One that differs is refused. An amount is taken only for
a service priced at the visit, or one with no price recorded. The name and amount are copied onto
each `visit_charges` row, so a service renamed or repriced later leaves past bills as they were.
Amounts are integer paise, bounded by the API and a database CHECK.

**Who:** a new `visit_charges` resource. Owner, Manager and Staff read and record. A Doctor reads
the bills of their own patients' visits, records none, and closes a visit without one. Platform
roles and the voice agent have no grant. A charge needs a payment mode, and a payment mode a charge.

**The voice agent is unchanged in how it talks.** It still asks whether a call is a first visit, a
follow-up or something else, and it never lists services. A service that is not bookable is left out of
everything it can offer or quote, and a bookable one priced at the visit is described as such
rather than given a price.

**Audit:** closing a visit and correcting its charges record the number of lines and the payment
mode, never an amount, so no sum sits in an audit row beside a patient's visit.

**Not included:** tax, discounts, receipts or invoices, revenue in the reports, and unpaid balances.

## D-032 A follow-up date books the follow-up at the first free time that day

Decided 2026-12-01 with the clinic, for the pilot.

**What:** when a visit is marked as visited with a follow-up date, the server books the follow-up
appointment in the same transaction: the first free time that day, with the visit's patient,
doctor and service, as a desk booking (so CONFIRMED, D-027). The follow-up task is still recorded.
The visit's response names the appointment it booked.

**When it cannot:** a day with no free time, a date past the advance booking limit, or a service no
longer bookable books nothing, and the booking sheet opens on that day for the desk to choose, as it
did before. A follow-up is never left unbooked without the desk seeing it.

**Why:** the clinic reads a follow-up date as an appointment, and asking for a time every visit was
a step the desk did not want. The first free time is predictable and the desk can move it.

## D-034 The CallFlow phone signs in with the owner's credentials and shares AI hours with the dashboard

Decided 2026-12-10 with the clinic. Replaces the pairing-code flow. **Its AI hours part is
replaced by D-042:** the hours are now the clinic's, set only on the dashboard and read by the
phone. Sign-in, the device token and the SIM reports below still stand.

**What:** the CallFlow Android app (its own repository, so `apps/android` and its rules do not
apply) signs in with the clinic owner's dashboard email and password. Only `CLINIC_OWNER` may sign
in for now. The phone gets an opaque device token, stored as a hash, sent as `X-Device-Token`, and
it carries no role: once the owner signs in, anyone at the clinic uses the app. There is no limit
on phones per clinic. Each phone reports its model and its SIMs (slot, SIM name, carrier, number
where the phone knows it, forwarding status).

**AI hours** are rows per SIM (days as a Monday-first bitmask, a clinic-local start and end, an
optional name, on or off), created, edited and deleted from the phone or from the Clinic phones
tab of the dashboard's Mobile App page (owner only), on the same rows. Each row records
where it was created and last changed: the phone, or the dashboard and the user. The routing
mode (always AI, reception, follow the hours) stays in the app and never reaches the API.
D-043 replaced this: the owner now sets it per phone on the dashboard. The contract is `docs/features/callflow-devices.md`.

**Rules that close the gaps:**

- Sign-in shares the dashboard's rate limits, lockout and failure answer. A manager, staff member
  or a user with a temporary password is refused with a reason.
- Every phone request re-checks the owner who signed in and the clinic. A deactivated owner, a
  reset password or a suspended clinic signs the phone out on its next request, and every refusal
  is one 401, after which the app rings for every call.
- Signing in again on the same install id rotates the token and keeps the phone's hours.
  Install ids are unique per clinic, not globally.
- Enabled windows on one SIM may not overlap, past midnight and Sunday into Monday included,
  checked under an advisory lock on the SIM. Hours may run past midnight.
- Every edit and delete carries the row's `version`, and a stale one is refused with 409, so the
  phone and the dashboard never silently overwrite each other. A phone create carries its own id,
  so a retry returns the existing row.
- A row is tied to a SIM of the same phone by a composite foreign key. A removed SIM keeps its
  rows, which cannot be edited onto it until it returns.

**Permissions:** a new `devices` resource, owner read and write, everyone else none. The owner
gains delete on `forwarding_schedules`, which the AI hours routes use for writes and deletes.
Managers keep what they had, and reach no phone route because they lack `devices` read.

**Why:** the clinic wants the login only to keep strangers out of the app, with the owner's
account as the gate, and wants the hours visible and editable from the dashboard while knowing
which phone and SIM each one belongs to. A pairing code was a second credential to issue and
explain for no gain.

## D-035 The server picks a caller's consultation, and no price is ever in the agent's prompt

Decided 2026-12-10 with the clinic (client requirements 2 to 4 and 8).

**What:** a consultation service carries a visit rule on the Services page: first visit, first
visit with an angiography, follow-up within so many months, or follow-up with an angiography,
plus an optional advance. One live service per rule (per gap for follow-ups), enforced by a
partial unique index. The agent offers one "Consultation" and the server picks the service:

- not in the records: a first visit. In the records, imported patients included: a follow-up
- the gap runs from the last COMPLETED visit in calendar months, and the shortest follow-up
  that covers it is booked. An angiography books the angiography follow-up whatever the gap
- no completed visit, or a case the clinic has not set up: the nearest consultation is booked
  and the fee is left for reception to confirm, never quoted from the wrong service

A fee is said only when the caller asks, through `clinic-info` `visit_fee`, worked out the same
way from the caller's own line. The prompt holds the questions and the tool calls, never a
price, so a price changed on the Services page is the price the next caller hears.

**The first visit's questions** (blood report, other reports, angiography) are stored on the
appointment, and a patient's location is an area and a city, never an address. All are patient
data: masked for platform roles, redacted from logs, and audited only as whether they were given.
A yes or no that was not asked is stored as null, never as no.

**Why:** the clinic prices a follow-up by how long since the last visit, which the agent cannot
know and the records can. Prices in the prompt would go stale the day the clinic changed one,
and letting the agent choose between tiers would let a caller choose their own price.

**Amended 2026-12-11, approved by the clinic.** At booking time nothing changes: a follow-up
booked before the earlier visit was marked done still goes in as the nearest (longest)
follow-up, with its fee left to reception. When a visit is then marked done, each of that
patient's later agent bookings still awaiting reception (SCHEDULED, made by the agent) that is
on a follow-up is tiered again: the gap runs from that visit to the booking's own day, with the
angiography answer the caller gave. The service, its end time and its price move in place, and
each move is audited as `appointment.service_retiered` with the two service ids. A booking
reception confirmed, or one the desk made, is never touched: a person settled it. A tier that
needs more time than the booking holds moves only when the doctor is free for the extra time
(no appointment and no time off before the new end), so a move can never run into the next
appointment. Otherwise it stays for reception. Reception can also change an appointment's
service in the reschedule dialog.

Visits marked done before this rule existed are caught up once by
`pnpm --filter @clinicai/api db:retier-pending-follow-ups`, which applies the same rule to every
clinic's pending agent follow-ups. It is safe to run again: a booking already on its tier is
left alone. It runs on the deploy that ships this rule, by a person, against production.

**Amended 2026-12-21, at the clinic's request after real calls.** Callers ask what a follow-up
or an angiography visit costs before they book, and the agent could answer only for the caller's
own case. `clinic-info` `fees` now says every consultation fee the clinic has set, by visit rule,
with the follow-up gaps and the advance, read from the Services page. Unchanged: no price is in
the prompt, the agent offers one "Consultation", and the server still picks which consultation a
caller books and pays, so a caller cannot choose their own price. `visit_fee` remains the answer
for the caller's own fee. The list of services still names no tier and no price.

## D-036 A confirmed appointment moves only later, and at most 7 days after its confirmed date

Decided 2026-12-10 with the clinic (client requirement 1).

**What:** once an appointment is CONFIRMED (a desk booking, or the agent's booking once
reception confirms it), a reschedule may move it only to the same or a later time, and no later
than the seventh day after the day it was confirmed for, on the clinic's calendar. Confirmed for
22 December, it may move to 29 December but not to the 30th, and not to an earlier time even on
the 22nd. The rule applies to the desk and to the voice agent alike, with no override.

The window is counted from the FIRST confirmation, kept on the appointment as
`confirmed_start_at` and carried across every reschedule, so moving a booking twice cannot walk it
further out than moving it once. A row confirmed before the column existed uses its own start. A
booking still awaiting confirmation (SCHEDULED, shown as Pending) has no window.

The rule is in `packages/shared` (`confirmedMoveWindow`), enforced in the appointments service
before the slot engine, and read by the reschedule form, which offers no day or time outside it.
The refusal names the last day, so the desk sees it and the agent can say it. The agent's
refusal is its own wording (the clinic's, 2026-12-10): the clinic policy, the last day it can
move to, and an offer to move it to a day up to then. It says nothing about refunds.

**Why:** the clinic holds a confirmed slot for the patient and wants a move to stay close to it.
A booking reception has not confirmed yet is still being arranged, so it is left free.

**Amended 2026-12-11, at the clinic's request.** A confirmed appointment may also be brought
forward: it moves to any day from today up to the seventh day after its confirmed date. Booked
on 10 December for the 25th and moved on the 12th, it may go to any free time from the 12th to
1 January. The seven-day ceiling is unchanged and still counts from the first confirmation.
Today is the floor because the desk may place an appointment at any minute (D-026), and a
confirmed booking is not to be moved into an earlier day. The refusals now say "any day from
today up to" the last day (the agent: "to any day up to"), and the reschedule form offers
earlier days and times.

**Amended 2026-12-14, at the clinic's request.** The voice agent does not cancel a CONFIRMED
appointment. Its cancel tool refuses, cancels nothing, and says: "As per the clinic policy, a
confirmed appointment cannot be cancelled, and the advance paid is non-refundable. If you like,
I can move it to another day up to" the window's last day. This reverses, for this one refusal,
the earlier "nothing about refunds". If the caller still insists, the agent passes the request
to staff for a callback (the prompt's CALLBACK, flagged for attention). A booking still awaiting
confirmation is cancelled as before, and reception can still cancel a confirmed appointment
from the dashboard: the rule binds the agent only, so the clinic keeps the decision.

## D-037 The agent flags a call it could not handle, and the flag is a badge, not a task

Decided 2026-12-10 with the clinic (client requirement 7). WhatsApp hand-off is out for now.

**What:** the agent has two post-call output variables, `needs_attention` (yes or no) and
`attention_reason` (why, in its words). A yes marks the call `needs_attention`, with the reason
kept as patient data: masked for platform roles, redacted from logs, bounded at 300 characters.
A later delivery may set the flag, never clear it.

The Calls page shows a "Needs attention" badge on a flagged call ahead of how it ended, a filter
for flagged calls (`?attention=flagged` opens it), and the reason in the call sheet, marked as
the AI receptionist's. The flag is never cleared: every role stays read-only on `call_history`,
so there is no "handled" state, by the clinic's choice.

The overview's "Needs Attention" card is unchanged and still counts unanswered calls (missed,
abandoned, failed). The two are different things under similar names, which is a known overlap
to revisit if the clinic wants one count.

**Amended 2026-12-11: one count.** The clinic asked for it. "Needs attention" now means a call
the agent flagged OR one that ended unanswered (missed, abandoned, failed), everywhere: the
overview's card and its trend, the card's link (`?attention=flagged`), and the Calls filter
(`needsAttention=true`). The Calls page has one Outcome filter (All outcomes, Needs attention,
Answered, Missed) in place of the status list and the separate flag filter. The row's badge is
unchanged: "Needs attention" for a flagged call, how it ended for an unanswered one.

**Amended 2026-12-18: the overview shows totals.** The clinic asked for it. The "Needs
Attention" and "Awaiting confirmation" cards count everything in that state now, on any date,
whatever range is chosen: every call needing attention, and every appointment still SCHEDULED,
past visits included. Under each is how many of that total came in today. The period selector
still drives the cards' trend lines. "Awaiting confirmation" opens the Appointments list of every
SCHEDULED visit, and "Needs Attention" opens the Calls filter with no date. Because a call is
never cleared, the Needs Attention total only grows until a "handled" state exists.

**Why:** a call the agent cannot handle is one reception has to return, and the agent is the only
party that knows it at the end of the call. A flag the clinic cannot clear avoids a permission
change, and the date filter keeps the list workable.

## D-038 Withdrawn: no per-service exceptions for the agent, for now

Decided 2026-12-10, then withdrawn the same day by the clinic team.

**What was built and removed:** two settings on each service, "Mention to callers" (the agent
would confirm a service only when the caller named it) and "Booked by callback" (the agent would
offer no times and say reception will call back), for Panchakarma (client requirement 8). The
settings, the agent's handling of them and their screens are removed. Every service is again
listed, priced on request and booked into a slot by the agent, as before.

**What stays:** the two columns, `services.offered_to_callers` and `services.booked_by_callback`,
added by migration `20261210180000_service_caller_flags`. That migration had already been applied
to the live database, and migrations are additive, so they are not dropped. Nothing reads or
writes them, and every row keeps its default. If the exception returns, they can be used again.

**Why:** the clinic is not putting Panchakarma or any other exception for the agent in place for
now. A Panchakarma section added to the agent's Sarvam prompt for this decision should be removed
with it.

**Panchakarma parked (2026-12-15).** Neither the system nor the agent's prompt has any
Panchakarma handling while the clinic confirms what it wants. A short-lived D-039 (the agent
books a service with "Mention to callers" off when the caller names it, hides that service's
doctor from its lists, and records the report answers as No) was merged and reverted the same
day. It is kept, ready to merge, on the branch `feat/panchakarma-agent-booking`, with its
D-039 entry and the matching prompt section in `docs/features/panchakarma-prompt.md`.

## D-040 A minor's booking waits for their guardian's consent, recorded by staff

Decided 2026-12-15 with the clinic (compliance: consent for children under the DPDP Act).
D-039 is skipped here because it is held by the parked Panchakarma branch (D-038).

**What:** the agent asks only whether the patient is under 18 and sends the answer to `book` as
`minor` (yes or no). It never takes the guardian's name or consent on the call. A yes is stored
on the appointment as `minor_stated`, and the agent flags the call for attention so reception
calls back.

The guardian is stored on the patient, not the appointment, so the next visit does not ask
again: `guardian_name`, `guardian_relationship`, and `guardian_consent_at` with
`guardian_consent_by_user_id`, the staff member who recorded it. Those two are set by the server
from the session and the clock, never sent by the client. CHECK constraints keep a consent from
existing without both a name and a relationship, and without who recorded it.

A guardian is needed when the patient's date of birth makes them under 18 on the clinic's
today. With no date of birth, the caller's answer decides. A date of birth always outweighs the
answer.

- **Confirming is held.** `SCHEDULED` to `CONFIRMED` is refused with 409 for a patient who needs
  a guardian and has no consent. The appointment drawer shows a guardian panel, saved through
  the patient update, and the Confirm button stays disabled until the consent is recorded. The
  list marks such a row "Guardian needed".
- **The desk form asks.** Saving a date of birth under 18 needs the guardian's name,
  relationship and consent. A patient registered before this rule can still be edited without
  one, as long as the date of birth is not changed.
- **Desk bookings are not held.** They are confirmed on creation (D-027), and a visit's
  follow-up is booked confirmed (D-032). Both still show "Guardian needed" until it is recorded.
- **Changing the guardian clears the consent** unless it is recorded again for the new one.
  Recording it again for the same guardian keeps the first record. Sending `false` withdraws it.
- **Audit rows say whether a guardian exists and whether consent was recorded or withdrawn,**
  never the guardian's name. The guardian fields are masked for platform roles.

**Why:** a minor's data needs a parent's or guardian's verifiable consent, and a phone call
cannot verify it. Staff calling back can. Holding only the confirmation keeps the agent's
booking and the slot, so the call is not wasted, while nothing is confirmed for a minor without
a recorded consent.

## D-041 Every change to the data is kept, with its old and new values, in a history only the owner can read

Decided 2026-12-16 with the product owner: if something goes wrong, we must be able to see who
changed which data, when, from which IP address and which login, and what it was before.

**What:** a trigger on every application table copies each INSERT, UPDATE and DELETE into
`history.data_changes` (`apps/api/prisma/sql/010_data_change_history.sql`). Each row holds the
table and row, the operation, the columns that changed, the values before and after (the whole
row for an insert or a delete), and who made it: the kind of actor (user, phone, AI receptionist
or system), the user and role, the phone, the request id, the IP address, the user agent, and
the database login.

- **The database writes it, not the services.** Nothing can skip it: a dashboard edit, a voice
  agent booking, a job, a script and a direct edit in psql are recorded alike. The API passes who
  is acting in a transaction-local setting, `app.actor`, in the same statement that sets the
  tenant scope, so it costs no round trip.
- **Its own schema, closed to the API.** `app_user` has no privilege on `history` at all, so the
  application can neither read nor rewrite it. Rows are written only by the trigger function,
  which runs as the owner. For now it is read as the owner, from psql
  (`docs/features/change-history.md`). A super admin screen will read it later through a narrow
  path of its own.
- **Secrets are never copied.** A column whose name ends in `_hash` is recorded as `<hidden>`,
  so a password change is visible and the hash is not.
- **Not a change:** an update that touches only `updated_at` or `last_seen_at`.
- **Left out:** `audit_logs` (already append-only), `refresh_tokens` (rotated on every refresh,
  sign-ins are in the audit log), `webhook_events` and `call_transcript_turns` (provider data
  written once), and the two migration ledgers.
- **New tables are covered without remembering.** `db:sql` adds any missing trigger on every
  run, and `tests/data-change-history.test.ts` fails if a table is without one.

**How it relates to rule 5.** Audit rows still never hold patient values. This history is a
different store with a different reader: it holds the values by design, so it is closed to
the application and to every clinic role, and it is protected like the patient tables
themselves.

**Open:** how long the history is kept, and what happens to a patient's history when their
data must be erased, are not decided. Both are in `docs/BACKLOG.md` (H1).

**Why:** the audit log answers who did what, but not what the data was before. A patient's
details are edited in place, so without this an overwritten phone number, a changed bill or a
moved appointment could not be put back or explained.

## D-042 AI hours are set on the dashboard, for every phone or for chosen phones

Decided 2026-12-16 with the clinic. Replaces the AI hours part of D-034.

**What:** the clinic's AI hours are kept in `clinic_ai_hours`, and the owner adds, edits and
deletes them on the AI hours tab of the Mobile App page, the third tab beside Install the app and
Clinic phones. Each window is either **for all phones**, the default, which every phone follows,
including a phone signed in for the first time later, or **for chosen phones**, named in
`clinic_ai_hours_phones`. Signed-out phones can be chosen and follow the hours once signed in
again. Every SIM in a phone follows the windows that reach that phone: phones are chosen, not
SIMs. The Clinic phones tab lists, under each SIM of a phone, the windows that reach that phone,
with a button to the AI hours tab.

**A window can be removed from one SIM** on the Clinic phones tab, and put back there. That SIM
stops following it, and the window stays on the AI hours tab and on every other SIM it reaches,
at the same version. The removal is a row in `clinic_ai_hours_sim_exclusions`. A removed window
stays listed under the SIM, marked, with Add back. Removing a phone from a window forgets the
removals for that phone's SIMs, so choosing it again gives every SIM the window. Removals do not
change the overlap check, which stays per phone.

**The phone only reads them.** `GET /devices/me/ai-hours` keeps its shape: each window that
reaches the phone is sent once for each SIM still in it that it was not removed from, with a stable id derived from the window
and the SIM, and `DASHBOARD` as its source. A phone signed in later gets the all-phones windows
with nothing to do.
The phone's add, edit and delete answer 403 "AI hours are set on the clinic dashboard.", after the
token check, so a signed-out phone still gets the 401 it acts on. The CallFlow app must stop
offering those actions.

**Rules kept from D-034:** a window has days as a Monday-first bitmask and a clinic-local start and
end, may run past midnight, and may not start and end at the same time. Enabled windows that reach
a common phone may not overlap, checked under an advisory lock on the clinic's hours, so two
phones may have different hours at the same time but no phone gets two at once. Every edit and
delete carries the row's `version`, and a stale one is refused with 409. A window for chosen
phones must name at least one phone of the clinic, and one for all phones names none.

**The old rows:** the per-SIM `ai_hours` rows are left in the table, no longer read or written,
and are not copied into the clinic's hours. The owner sets the clinic's hours once on the new tab.
Dropping the old table is backlog item CF2.

**Permissions:** unchanged. The routes declare `devices:read` (the owner) and the service also
checks the `forwarding_schedules` action. Managers reach none of them.

**Why:** the clinic wants one place to say when the AI answers: a default for every phone, which a
new phone picks up by itself, and hours for particular phones where they differ, rather than
setting the same hours on each SIM of each phone and keeping them in step. Keeping the
phone's read contract unchanged means the app needs no change to follow the dashboard.

## D-043 How each phone routes calls is set on the dashboard, per phone

Decided 2026-12-16 with the clinic. Replaces the routing mode part of D-034.

**What:** every CallFlow phone has a call routing, kept on its `devices` row as `call_routing`:
`RECEPTION` (every call rings at reception), `AI_HOURS` (calls go to the AI in the phone's AI
hours, D-042, and ring at reception otherwise) or `ALWAYS_AI` (every call goes to the AI
receptionist). A new phone starts at `AI_HOURS`. The owner sets it per phone in the "How each
phone answers" card at the top of the AI hours tab, which lists every phone of the clinic,
signed-out ones marked. A signed-out phone keeps its setting and follows it once signed in again.

**The phone only reads it.** It comes back as `callRouting` on `PUT /devices/me` and on
`GET /devices/me/ai-hours`, the two calls the app already makes, and no phone endpoint changes
it. A phone that is refused (signed out, owner deactivated, clinic suspended) still rings for
every call, whatever its setting.

**Rules:** `PUT /devices/{deviceId}/call-routing` takes `devices:write`, the owner's cell, as
signing a phone out does. Another clinic's phone answers 404. A change is audited as
`device.call_routing_changed` with the old and new values, and setting the value a phone already
has changes nothing and records nothing. There is no version check: the last choice wins, which
is safe because each choice is the whole setting.

**Why:** the clinic wants to decide from one place how each phone answers, as it does for the AI
hours, rather than setting it on each phone by hand.

## D-044 The clinic owner reads their own clinic's change history on the Activity log page

Decided 2026-12-16 with the product owner: the clinic owner needs to see who added or changed
what in their clinic, when, and from which computer, without asking us to open the database.

**What:** an Activity log page in the clinic dashboard, below Mobile App, reading
`GET /api/v1/change-history`. Each entry shows when, the section and record (a patient's,
doctor's, service's or team member's name, or the patient an appointment is for), what was
added or each field before and after, who made it (name and email, or the AI receptionist, a
clinic phone, ClinicAI support or the system), and the IP address and browser it came from.
The same email signed in on two computers is told apart by the IP address and browser.
Filters: a date range, a section, and one person (by clicking their name). Paged by cursor.

- **The clinic owner alone.** A new matrix resource, `change_history`, readable by
  `CLINIC_OWNER` and nobody else. The history holds the values before and after, so it is
  patient data, and every read is audited with a count only.
- **One narrow way in.** `history.clinic_changes` (`prisma/sql/013_change_history_clinic_read.sql`)
  is a SECURITY DEFINER function that returns rows only for the clinic named by `app.org_id`,
  the tenant scope's own setting. It takes no organisation argument, so nothing a request sends
  can widen it. `app_user` gets USAGE on the schema and EXECUTE on this function, and still no
  privilege on the table, so it can neither read another clinic's history nor change any of it.
- **Read only.** Nothing on the page or in the API edits or deletes the history.
- **Everything written: added, changed and removed** (amended 2026-12-16 at the owner's
  request, after the first version left deletions out).
- **One save, one entry.** A doctor's hours, the clinic's hours, a doctor's services, a
  visit's charges, the clinic's questions and its phone numbers are saved by deleting the old
  rows and writing new ones. Shown row by row, one edit read as a pile of rows added. The API
  groups the rows one transaction wrote (the same SQL file returns
  `transaction_id`) and compares the old set with the new
  (`apps/api/src/modules/change-history/change-sets.ts`): hours by weekday
  (`Monday: 9:00 am to 1:00 pm, then 9:00 am to 2:00 pm`), other sets as items added and
  removed. A save that wrote back the same set leaves no entry. Paging is by save, so a save
  is never split across two pages unless it is bigger than one.
- **It updates on its own.** The newest page re-reads every 30 seconds while the tab is in
  view, and every screen re-reads when the tab regains focus.
- **The IP address.** `::1` means the browser and the API are on one computer, which happens
  only in local testing, and reads "This computer (local)". On the server the real address
  shows only when the API trusts the proxy (`TRUST_PROXY`).
- **Not shown:** ids, `organisation_id`, `created_at` and `updated_at`. A reference such as
  `doctor_id` is shown by the name the clinic has for it. A hashed secret reads "Hidden".

**What it does not change:** D-041 stands. Platform roles still have no read path, and the
super admin screen, retention and erasure remain in `docs/BACKLOG.md` (H1).

**Why:** the owner is the one who has to answer "who changed this?" in their clinic, and the
history was readable only from psql by us.

## D-045 Production runs on the company's own server: API, dashboards, database and files

Recorded 2026-12-16 from the team, describing production as it already runs. Supersedes the
hosting parts of D-018, D-019 and D-020.

**What:** one company server holds everything production needs.

- **The API** runs under systemd from `/opt/clinicai`, configured by `/etc/clinicai/api.env`.
- **Nginx** terminates HTTPS for `clinicai.webosmotic.com` and serves both dashboards as built
  static files, the admin console under `/admin`, passing `/api/` to the API.
  `clinic.webosmotic.com` redirects dashboard pages to it. Vercel and Render are no longer used.
- **PostgreSQL** runs on the same server, reached by the API over the local machine.
- **Files** (call recordings, prescriptions, patient reports, stored report PDFs) are kept in
  SeaweedFS on server disk, reached through its S3 gateway and served at `/files/` as short-lived
  signed links (ADR-0002, `docs/operations/local-storage.md`).
- **Backups** of the data are taken daily, encrypted, kept for one month, and stored both on the
  server and in a separate drive folder (`docs/operations/backup-and-restore.md`).

**What still binds from the decisions it replaces:**

- Responses are buffered and never streamed (D-007).
- No file is public. Files are reached only through presigned links, issued after the API's
  permission and tenant checks.
- Object keys carry ids, never names.
- Tenant isolation still rests on transaction-local `set_config` inside one transaction, so a
  connection pooler put in front of PostgreSQL must run in transaction or session mode, never
  statement mode.

**What it costs, stated plainly:** the API, the database and the files share one machine, so
that machine's disk, power and network are a single point of failure for all three. The
off-server copy of the backups is what survives its loss, which makes restoring from it the
check that matters (`docs/BACKLOG.md`, B1).

**What the move left behind:**

- **The dashboards' security headers.** They are written in each app's `vercel.json`, which
  Nginx does not read. Nginx must send the same headers itself
  (`docs/operations/deployment.md`). Until that is checked against the live site, it is not
  known that production sends them.
- **The older copies of files in Backblaze B2.** They stay while the B2 read fallback is on
  (ADR-0002), and are deleted only after migration is verified and the agreed retention ends.

**Why:** the team chose to run the product on its own infrastructure, which keeps patient data
on a machine the company controls.

## D-046 An upcoming appointment can be edited: its details in place, a move as a reschedule

Decided 2026-12-23 with the clinic, which asked that every detail of an appointment be editable.

**What:** reception and the owner can edit an upcoming appointment (Pending or Confirmed) from
"Edit or reschedule": its doctor, service, date and time, its note, and its booking answers
(blood report, other reports, angiography). It is one request, `PATCH /appointments/:id`, which
changes only the fields it is sent.

- **The note and the answers change in place**, on the same appointment.
- **A new time, doctor or service is a move**, and goes through the reschedule rules unchanged:
  a free slot, patients per slot (D-026), and the confirmed window (D-036, still in force for
  edits). Like a reschedule it makes a new appointment and cancels the old one, in one
  transaction, so the history keeps both. An edit that moves and changes the note writes the new
  note on the new appointment, in the same transaction, so a refused move changes nothing.
- **Only an upcoming appointment** is edited this way. A completed, not-visited or cancelled one
  is refused with a 409.
- **The audit row names the fields that changed**, never their values (root rule 5). The values
  are in the change history (D-041).
- The permission is the one booking uses, `appointments: write`, with a doctor's `own` scope.

**Why:** a phone booking is often taken with a detail wrong, and reception fixes it when they call
to confirm. Moves keep the reschedule rules because the clinic set those rules, and an edit that
went round them would undo D-036.

**Amended 2026-12-23: the owner corrects a visit after the fact.** The clinic asked that a
completed appointment be editable too. The owner, and only the owner (`appointment_corrections:
write`, a matrix row of its own), may correct an appointment through
`POST /appointments/:id/correction`:

- **A completed or not-visited visit** is corrected in place: its time, doctor, service, note and
  answers. No slot, capacity or window rule applies, because the visit already happened. A past
  visit may name a doctor who has since left. The bill is not touched (D-031): a new service
  changes no money, and the bill is corrected on its own.
- **The patient of any appointment that is not cancelled** can be changed. The visit's
  prescription and follow-ups move to the same patient in the same transaction, so one visit's
  records are never split across two people. The dashboard asks the owner to confirm the move by
  both patients' names.
- **An upcoming appointment's time, doctor or service** is never corrected here: that is Edit,
  with its rules. A cancelled appointment is not corrected at all: it is rebooked.
- **A reason is optional**, up to 500 characters. It was required at first and made optional the
  same day, at the clinic's request. When given, it is stored on the appointment with the time
  of the correction (`correction_reason`, `corrected_at`, an additive migration), shown in the
  details panel. It is said to be not patient data, like a cancellation reason, and is masked for
  platform roles. The audit row names the fields and never the values or the reason. Every value
  before and after is in the change history (D-041).

**This changes the stance** in `packages/shared/src/appointment.ts` that a terminal status is a
record that is not rewritten. The STATUS still is: a correction never changes a status, and no
transition out of COMPLETED, CANCELLED or NO_SHOW exists. What can now be corrected is the record's
other fields, by one role, with the old values kept.

## D-047 The call's start hands the agent the clinic's week, and a shared line is asked by name

Decided 2026-12-28 with the clinic, after real calls in which the agent asked questions in a
different order on every call, learned a day was closed only after three questions, and asked a
registered patient for their name twice.

**What:**

- **A new tool endpoint, `POST /voice/tools/identify-caller`**, for Sarvam's "Identify Caller"
  tool that runs before the greeting. It answers exactly what `lookup-patient` answers, plus
  `data.clinicContext`: one sentence with the clinic's name and address, its opening hours and
  each doctor's week, the free consultation times of the next 7 days from today, and every fee.
  The agent keeps it for the whole call and checks availability again only for a day beyond it,
  or when the booking itself finds the time gone. `lookup-patient` is unchanged and still used
  during the call.
- **The context names nobody.** It is clinic data only. The free times are read for the
  consultation this line would book: the matched patient's own, a new caller's first visit, or,
  on a shared line that has not said who it is, the longest consultation, because a time with
  room for the longest has room for any. D-025 and its amendments are unchanged.
- **A shared line is asked by name, not for a full name.** Where a reply needs to know which of
  a line's patients it is for (a fee, a booking), it now names them, "Which patient is this for:
  A or B? Or is it for someone new?", on a line of two to four records. A line of five or more is
  still asked for the full name and nothing is read out (the D-025 amendment of 2026-12-21).
- **Availability does not wait for the patient.** `check-availability` on a shared line reads the
  day for the longest consultation instead of asking who it is for. The booking settles the
  patient, as it always has.
- **A day with nothing free says the doctor's week before the question**, so "Sunday: the clinic
  is closed" is followed by when the doctor does sit, then "Which other day would you like?".

**Why:** the agent cannot plan a call it does not know the shape of. With the week in hand it
answers "Sunday?" at once, and the questions that only matter for a booking can wait until a time
is agreed. A caller asked for "the full name" on a family's phone had already been greeted as
that family, and naming the choices is what a receptionist would do.

**Not done, deliberately:** the other tools do not set the agent's caller variables. Sarvam saves
a tool's reply fields into variables, and a reply without the field could clear the name and the
summary mid-call. The prompt asks `lookup_patient` once a name is heard instead.

## D-048 A weekly report is emailed to each clinic every week, from a mailbox the platform owns

Decided 2026-12-24 with the product owner. Amends D-003 for this one purpose: an email provider
now exists, as SMTP through a mailbox the platform owns, sent with Nodemailer.

**What:** every week, on the day and at the clinic time the platform team chose for it (Monday at
9:00 AM until changed), each clinic with the report switched on is
emailed a short report of last Monday to Sunday, written for an owner who is not technical, with
the full report attached as a one-page PDF.

**The email is the short version (amended 2026-12-29, at the product owner's request):** it is
read in a few seconds and holds only:

- the week's dates, highlighted under the title;
- one warm line from the team ("It was a pleasure taking care of your patients' calls last week.").
  It says only what is true of that week, and never what would have been lost without the AI, which
  nobody can measure;
- the figure that matters most, set large and as real amounts, so nobody has to work anything out:
  "₹30,090 of ₹78,790", billed from appointments the AI receptionist booked. With no money billed
  it is the bookings, then the calls. The total billed is D-023's figure without the source filter,
  so the AI receptionist's amount is always a part of it;
- the other two results as cards, the calls with how many minutes they ran in total. Every figure says whose it is and what it is out of. The
  difference from the week before is in the PDF only (product review, 2026-12-29);
- a line saying the full report is in the PDF. There is no link or button: it informs, and nobody
  is expected to go from it to the dashboard.

**The PDF is the long version:** it opens as the email does (the week, the opening words, the main
figure and the two cards), then adds:

- a short summary in plain sentences: how many calls the AI receptionist answered, how many
  appointments it booked and their share of all bookings, and what completed visits from its
  bookings were billed. That is D-023's figure (bills of completed visits the agent booked, by
  visit date), so the email and the dashboard never disagree;
- on each result, the change as a percentage and the week before's number;
- how many calls were missed, cut short or flagged by the agent, by the dashboard's own "Needs
  attention" rule;
- calls answered on each day beside the same day of the week before, on the clinic's calendar;
- the week's appointments and amount billed, each split between the AI receptionist and the front
  desk, with each one's share as a percentage (by visit date, as below).

What the calls were about is left out. (`calls.outcome` is written since D-049, for bookings, moves
and cancellations only.)

**An appointment belongs to the week its visit is in (amended 2026-12-29):** the first version counted
appointments by the day they were booked, while the billed amount was by the day of the visit. An
owner comparing the email with the Reports page for the same dates found 23 in one and 19 in the
other. Both are now by visit date, whatever the appointment's status, which is what the Reports page
counts. The Reports page is the reference for every figure the two share (appointments, the AI
receptionist's part of them, the amount billed and the calls answered), and a test compares them.
The Overview's "AI Bookings" card still counts bookings by the
day they were made, so it can differ from this email.

**It reports and never sells (amended 2026-12-28, at the product owner's request):** the first
version said the calls came "while your clinic was closed" and that "without it, these patients
and this money would have been missed". Both are removed. They read as a sales pitch, and neither
is measured: the report counts every call the agent answered, at any hour, and nobody can know
what a caller would have done. The report is a courteous business letter with its figures, and
a quieter week is stated in the same tone as a busy one, with no red or green. The email and the
PDF take their figures from the same place, and use the clinic
dashboard's theme: its brand gradient, its colours and the ClinicAI mark, which travels inside the
email as a picture so it shows without the reader allowing pictures from the web.

**Who sets it:** the platform team, in the admin console (`organisations: write`), not the clinic,
at the product owner's request: the team sends a test to its own inbox first, then sets the
clinic's address and switches it on. Off by default. A clinic owner can see the setting for their
own clinic (`organisations: read`) and cannot change it. At most five recipients.

**How it is sent:** a pg-boss job every quarter of an hour sends each due clinic's report once.
(It was hourly until 2026-12-29. The schedule is in UTC, so in India an hourly run fell at half past
and the report would have left at 9:30.)
Due means switched on, with recipients, past the clinic's chosen day and time, and not already sent
for that week (the week sent is kept in the clinic's settings). A run missed while the API was down
sends late, until the next chosen moment.

**The day and time are chosen per clinic (added 2026-12-29, at the product owner's request):** in the
admin console, any weekday and any quarter hour, on the clinic's clock. Whatever the day, the report
covers the last full Monday to Sunday, so it still matches the dashboard's weeks. Switching the
report on, or changing its day or time, never sends one at once: the first is the next chosen
moment, and the console shows when that is and which week it covers. A week already sent is not sent
again after a change of day.

Each send reads the figures in the clinic's scope, sends outside any transaction, and only then records the week and an audit row (`weekly_report.sent`, with the week
and how many recipients, never an address). A failed send records nothing and the next run tries
again.

**The mailbox:** `REPORT_EMAIL_HOST`, `REPORT_EMAIL_PORT`, `REPORT_EMAIL_USER`,
`REPORT_EMAIL_PASSWORD` and `REPORT_EMAIL_FROM_NAME` in the API's configuration, nothing in code or
the database. For the product's Gmail account: smtp.gmail.com, port 465, and a Google app password
(2-Step Verification on), never the account password. With none set, nothing is sent and the
admin console says so. Tests never use a real mailbox.

**A server that must not send them (added 2026-12-31):** the team's sign-in emails (D-050) use the
same mailbox, so turning it on for them also turned on the reports. `WEEKLY_REPORT_AUTO_SEND=false`
stops the scheduled reports only. It is for a developer's machine and the test server, and it is on
when not set, so production needs nothing.

**Totals only:** no patient name, phone number or note is in the email or the PDF.

## D-049 A call is linked to what the agent did on it, by the caller's line and the time

**Date:** 2026-12-30. The Call logs report said "Led to a booking: 0" in a week when the agent had
booked appointments. The report counted `calls.outcome`, and nothing had ever written it.

**The rule:** when a call is stored, the audit trail is read for what the AGENT did between the
call's start and 30 seconds after its end (a caller can hang up while the booking is being saved).
Only appointments of a patient on that caller's line, or of the patient the call is linked to,
count. The call then gets its outcome (BOOKED, RESCHEDULED or CANCELLED) and its appointment.

- **One call, one outcome.** A booking outranks a move, and a move outranks a cancellation. A call
  that made two bookings is one call that led to a booking.
- **Never guessed.** The transcript and Sarvam's summary are a model's words and are not read. A
  change made by the front desk during the call is not counted. A call with no match stays NONE,
  which the report shows as "No action": the caller only asked something, or the agent saved the
  booking under a number other than the line it was made from.
- **It is joined by line and time** because whether Sarvam names the call to a tool is still an open
  question. If it does, the call's id replaces this rule.
- **It repairs itself.** The hourly catch-up runs it again for the last six hours' calls. Calls from
  before this decision are linked once with `pnpm --filter @clinicai/api db:backfill-call-outcomes`.

**What it changes for a doctor:** a doctor sees the calls attached to their own appointments. No call
was attached before, so a doctor's Call History was empty. It now lists those calls, as intended.

**The two reports still count different things.** Call logs is by the day of the CALL, Appointments by
the day of the VISIT, so a call this week for a visit next week is in one and not the other.

**"Missed" is now "Missed by the AI receptionist":** a call that reached the agent and lasted no time.
A call that rang at the clinic and was never forwarded is not known to the platform.

## D-050 An internal admin has only the sections a super admin gave them

Decided 2026-12-31 with the product owner. The admin console has two roles. A super admin does
everything, and creates the internal admins. An internal admin does what a super admin ticked for
them, section by section, with read, write, update and delete.

**Two checks, not one.** The matrix in `permissions.ts` still says the most a role can ever do.
`packages/shared/src/admin-access.ts` names the 18 sections and holds the rule for one person. Every
permission check an internal admin can reach names its section as well (`hours:update`). A check that
names none refuses them, so a new endpoint nobody thought about is closed to them, not open.

- **Stored on the person:** one nullable column, `users.admin_grants`. No value means no access. A
  constraint allows it only on an internal admin.
- **Read from the database on every request** for a platform user, not carried in the access token.
  A change works at their next click. A removed or demoted person is refused at their next request
  instead of when the token runs out. Clinic users are not looked up, and are unchanged (D-002).
- **Seeing comes first:** write, update or delete needs read, and a section inside a clinic needs the
  clinic list. The form does this by itself and the server refuses anything else.
- **Nobody changes their own access**, which also keeps at least one super admin in place.
- **Deleting a person** is possible only once their access is removed, and never when a record that
  has to be kept names them (a support session, for one). The audit trail keeps their id, and the
  database's own history (D-041) keeps the deleted row.
- **The Team page is a super admin's** and is not a section that can be given away.
- **Every change is audited** with the sections given, never a name, an email or a password.

**One matrix cell is wider:** `doctors_services_hours` for an internal admin goes from read to read
and write, so that the doctors and services sections can be given. Until now no internal admin could
change them. A person still needs the tick.

**Passwords are as in D-003, amended:** the temporary password is emailed to the person, and is shown
to the super admin only when it cannot be. It leaves the weekly report's mailbox under its own sender
name, `TEAM_EMAIL_FROM_NAME` ("ClinicAI" when unset). A super admin can give an internal admin a new one. Another super admin's is reset only with
`pnpm reset-password`, so that nobody can sign in here as an equal and leave the wrong name in the
trail.

**People who were internal admins before this** keep exactly what the role allowed: the migration
writes it for them.

**Not offered as a tick, because the console has no such action yet:** changing AI hours, changing or
removing a clinic's logins, and seeing patient names. Each is added to its section when it is built.
