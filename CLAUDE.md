# ClinicAI Voice Agentic Platform

Multi-tenant SaaS for clinics: an AI voice receptionist (Sarvam) plus dashboards to run the clinic.
It stores patient health data. Treat every change as production code in a regulated domain.
Quality beats speed: a slower correct change is always better than a fast risky one.

**Read `docs/DECISIONS.md` first, every session.** It holds the settled choices that bind
every change: the working method, token storage, the temporary-password flow, the Sarvam
agent and webhook arrangement, the response-buffering constraint, and what must land before
the voice work. A change that contradicts one is a change to the decision, not a code review
comment.

Tickets and prompts live in docs/ROADMAP.md, which is git-ignored and local to the
machine planning the work. It is never committed, so a fresh clone will not have it:
ask for the ticket text. Work only on the ticket I name, and do not start other tickets.

## Repo map
- `apps/api` Express + TypeScript + Prisma + PostgreSQL + pg-boss (API, webhooks, jobs)
- `apps/clinic-web` React dashboard for clinics. `apps/admin-web` React internal admin console.
  Each is standalone and holds its own copy of the tokens, primitives, session and shell
  (D-009), because the two are to be split into separate repositories. A change to one of
  those shared pieces must be applied to both: nothing enforces it
- `apps/android` call-forwarding app only (no patient data on device). BUILT LAST: do not start it until the API, admin-web and clinic-web are complete and signed off. Ignore it for all earlier work. The CallFlow phone app is a separate repository and does not follow these rules: its API (owner sign-in and AI hours, D-034) is in `apps/api/src/modules/devices`.
- `packages/shared` zod schemas, enums, permission matrix. `packages/api-client` the typed API
  client, hand-written for the five auth endpoints until M1-03 generates it from OpenAPI
- `docs/` DECISIONS.md (binding choices), BACKLOG.md (committed debt and its due point),
  design-system.md (the tokens and where each value came from), features/, ADRs, STACK.md,
  runbook. Per-app rules live in each app's own `CLAUDE.md`
- `apps/api/src/voice/prompts/` the master prompt, one file per version, plus the registry and
  the renderer. A version a clinic is marked as running is never edited
- `ClinicFlow Interactive Prototype/` the Figma Make export the design system was extracted
  from. Reference only: not linted, type-checked, built or shipped

## Commands (run from repo root)
- `pnpm dev` | `pnpm check` (build + typecheck + lint + test; MUST pass before you say "done")
- `pnpm test` | `pnpm typecheck` | `pnpm lint` | `pnpm db:migrate` | `pnpm db:seed`
- `pnpm bootstrap:super-admin <email> "<name>"` the first platform administrator. One-off,
  refuses if one exists, and deliberately runs against production behind a confirmation
  variable. `pnpm prompt:render <clinic>` writes a clinic's master prompt to stdout.
  Both are documented in `docs/features/pilot-clinic.md`

The gate asserts only what it runs. There is no OpenAPI drift leg: it was a stub that
always exited 0, and a gate that always passes is worse than no gate. The real one
arrives with M1-03, tracked in `docs/BACKLOG.md`.

**The browser tests are not in the gate either.** `pnpm e2e` in either web app needs the
API, a database and a provisioned clinic, so it cannot run on a clean checkout. It is also
the only thing that can prove the refresh cookie is actually sent: supertest sends no
`Origin` header and jsdom has no shared cookie jar. Both suites are green as of 2026-10-29,
12 of 12, so the cookie arrangement is verified rather than reasoned. It is also the layer
that caught a StrictMode bug which made sign-out a silent no-op, so run it after any change
to the session. Setup is in `docs/features/sign-in.md`.

## How to work on every task
1. Read `docs/DECISIONS.md` and the relevant skill(s) below, then PLAN: files to touch, tests to add, risks. Wait for approval on anything that changes schema, auth, permissions or tenancy.
2. Make the smallest change that solves the task. No drive-by refactors, no unrelated formatting.
3. Write tests in the same change. Run `pnpm check`. Report failures verbatim; never claim success you did not observe.
4. If a requirement, provider behaviour (Sarvam) or clinical rule is unclear, ask. Do not guess or invent API shapes.
5. Finish with: what changed, what you tested, what you did not test, follow-ups.

## Non-negotiable rules (security and data)
1. Every tenant table has `organisation_id`. Prisma is used only inside repositories, via the tenant-scoped client from request context.
2. `organisationId` and `role` come only from the verified token or resolved mapping, never from body, query or headers the client controls.
3. Permissions come from `packages/shared/permissions.ts` and are enforced in the service layer. Hiding UI is never the control.
4. Never log or echo patient data (names, phones, dates of birth, notes, transcripts, prescriptions) or secrets. Log IDs only.
5. Sensitive reads and writes call `audit.record`. Audit rows never contain patient field values.
6. Secrets only from validated config / secret manager. Never commit `.env`, keys or real patient data. Test data is synthetic.
7. Cross-tenant access returns NotFound, not Forbidden.
8. Every create reachable by the voice agent accepts an `Idempotency-Key`; every webhook is stored first and processed idempotently.
9. The AI voice agent never diagnoses, prescribes or decides clinically. It books, reschedules, cancels, answers clinic information.

## Code quality rules
- TypeScript strict. No `any`, no `@ts-ignore` / `eslint-disable` without a one-line reason and a ticket. No `console.log`; use the logger.
- Validate every external input with zod (HTTP, webhook, job payload, env). Parse, do not trust.
- Small functions, named exports only, no default exports, no dead code, no commented-out code. Comments explain why, not what.
- Errors are `AppError` subclasses rendered as problem+json. Never swallow errors; never `catch {}` silently.
- Time: store and transmit UTC ISO-8601; convert to clinic timezone only at the edges. Phones: E.164. Money: integer minor units.
- Dependencies: ask before adding; exact versions pinned; prefer the standard library and what is already installed.
- Migrations are additive and reviewed by a second person. Never edit an applied migration. Never run migrations against shared or production databases from your session.
- Coverage floors: 90% lines for auth, tenancy, permissions, booking, webhooks; 80% elsewhere in `apps/api`.
- Conventional commits (`feat:`, `fix:`, `chore:`), small PRs, branch per task. Never push to `main`, never force-push.

## Skills (load the matching one before starting)
- API/service code: `backend-api-standards` · security, tenancy, PHI, auth: `tenant-security-phi`
- Schema, queries, migrations: `database-prisma-postgres` · tests and gates: `testing-quality-gates`
- Web code: `frontend-react-standards` · visual/UX work: `ui-design-system`
- Speed and scale: `performance-optimisation` · Sarvam, webhooks, jobs: `sarvam-voice-integration`
- Android (last phase only): `android-kotlin-forwarding` · deploy and operations: `release-readiness`
- Crossing module boundaries, new data flow or provider, ADRs: `system-design`
- Reviewing a diff (use in a fresh session): `code-review-checklist`

## Not in scope without written approval
Features not in the scope document, new providers, new infrastructure, new auth methods, multi-branch clinics, clinical decision-making.
