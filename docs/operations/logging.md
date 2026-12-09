# Logging

How the API logs, what each line means, and how to follow one problem from start to finish.
Written for whoever is reading the logs during an incident, and for whoever adds a new line.

## The shape of a line

Every line is one JSON object, written by pino to stdout. Staging and production emit JSON,
and development pretty-prints it. The level comes from `LOG_LEVEL` (see `apps/api/src/config.ts`).

These fields are added to every line automatically, from the request context:

| Field            | Meaning                                                           |
| ---------------- | ----------------------------------------------------------------- |
| `requestId`      | One id per request. Also returned to the client as `X-Request-Id` |
| `organisationId` | The clinic the request acted for, when there is one               |
| `userId`, `role` | The signed-in user and their role, for a dashboard request        |
| `level`, `time`  | pino's own: 30 info, 40 warn, 50 error, 60 fatal                  |

Lines written by the code below also carry an `event` field with a fixed name. Search and
alert on `event`, never on the message text, which may be reworded.

## What is logged

### Requests and failures

| Event or message       | Level | When                                                                        |
| ---------------------- | ----- | --------------------------------------------------------------------------- |
| `request completed`    | info  | Every request: method, URL, status, `responseTime` in ms                    |
| `http.slow_request`    | warn  | A request took 1 second or more. Has `route` (the pattern), `status`, `ms`  |
| `request rejected`     | warn  | A 4xx, with the error                                                       |
| `request failed`       | error | A 5xx, with the full error and its cause. The response itself has no detail |
| `request body refused` | warn  | A body too large or not valid JSON. The kind only, never the body           |

The URL in `request completed` keeps every query **key** but only the **value** of an allowed
parameter: paging, sort, period, status and ids. Everything else, including a patient search
(`?q=`), is written as `[REDACTED]`. The allow-list is `LOGGABLE_QUERY_KEYS` in
`apps/api/src/common/url-redaction.ts`. A new query parameter is redacted until somebody
decides its value is safe and adds it there.

### Every change to data, and every read of patient data

Every audited action is also a log line, named by the audit action as its `event`:
`appointment.created`, `appointment.rescheduled`, `appointment.cancelled`,
`appointment.status_changed`, `appointment.visit_completed`, `patient.created`,
`patient.updated`, `patient.imported`, `patient.read`, `prescription.uploaded`,
`prescription.file_accessed`, `patient_report.uploaded`, `visit.charges_updated`,
`call.ingested`, `call.recording_stored`, `call.recording_accessed`, `report.generated`,
`service.created`, `service.updated`, `doctor.created`, `doctor.updated`,
`doctor.hours.replaced`, the `clinic_settings.*` sections, `clinic_user.created`,
`organisation.*` and `support_session.opened`. The full list is every `action:` passed to
`audit.record` in `apps/api/src`.

Each line has `entityType`, `entityId` and the audit metadata (ids, counts, field names,
flags). It is written **only after the transaction commits** (`apps/api/src/db/committed-events.ts`),
so a booking that a later step rolled back is never logged as done. A transaction that
fails writes no event line: its failure is the `request failed` or `request rejected` line.

### The voice agent

| Event or message           | Level      | When                                                                                                  |
| -------------------------- | ---------- | ----------------------------------------------------------------------------------------------------- |
| `voice.tool_call`          | info, warn | Every tool call: `tool`, `outcome`, `status`, `ms`, and `callId` when the agent sent Sarvam's call id |
| `voice tool body shape`    | info       | The key names and value lengths of a tool's body, never the values                                    |
| `voice tool call rejected` | warn       | Input the tool would not accept                                                                       |
| `voice tool call failed`   | error      | An error on our side, with the cause                                                                  |
| `webhook refused: …`       | warn       | A Sarvam webhook that failed a check, with the reason                                                 |

`outcome` is one of `ok`, `refused` (the tool answered `ok: false`, for example no slot),
`rejected` (input not accepted), `failed` (our error), `unauthorised` and `rate_limited`.
A tool always answers 200, because the agent needs a sentence, so `outcome` is the only way
to tell a good call from a bad one. The spoken message is never logged: it is in the call's
transcript.

### Database, external services and the process

| Event                         | Level       | When                                                                                                                   |
| ----------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| `db.slow_query`               | warn        | A query took 500 ms or more. The SQL text, up to 300 characters, never the parameters                                  |
| `db.pool_error`               | error       | The database dropped an idle connection, with the pool name                                                            |
| `db.connection_error`         | error       | A connection could not be used, with the pool name                                                                     |
| `external.call`               | info, warn  | Every call to object storage or Sarvam: `service`, `operation`, ids, `ok`, `ms`. A failure is a warning with the error |
| `process.unhandled_rejection` | fatal       | A promise rejected with nobody handling it. The API then shuts down with exit code 1                                   |
| `process.uncaught_exception`  | fatal       | An exception nobody caught. Same shutdown                                                                              |
| `job finished`, `job failed`  | info, error | Every background job, with its name and duration                                                                       |
| `platform scope opened`       | info        | A cross-clinic query path was used, with the reason                                                                    |

Sign-in, sign-out, password changes and device pairing have their own lines in
`apps/api/src/modules/auth` and `apps/api/src/modules/devices`.

## What is never logged

Patient names, phone numbers, dates of birth, emails, addresses, notes, transcripts and
prescriptions, and every secret: passwords, tokens, cookies, API keys, the webhook secret and
any presigned URL. Log ids only.

Two layers enforce this, and neither replaces writing ids in the first place:

1. `apps/api/src/common/redaction.ts` blanks a known list of field names at any depth.
2. `apps/api/src/common/url-redaction.ts` blanks the webhook secret and query values in URLs.

Redaction works by field **name**. A value placed under an innocent name, or interpolated into
a message, is not caught. So a new line logs ids, counts and fixed codes only, and its test
checks that a synthetic name and number do not appear in the output.

## Following one problem

**One request.** Take the `X-Request-Id` the dashboard received (it is in every error the
API returns as `requestId`) and search for it. You get the request line, every event it
wrote, every external call it made, and its failure if it failed.

**One phone call.** Search `event = voice.tool_call` and `callId = <Sarvam call id>` to list
every tool the agent used, in order, with how each ended and how long it took. Each of those
lines has its own `requestId`, which leads to the events it wrote (an `appointment.created`,
for example).

**Something is slow.** Search `http.slow_request` for the routes, then `db.slow_query` and
`external.call` with a high `ms` inside the same `requestId` to see which part was slow.

**Something crashed.** Search `level >= 60`. The `fatal` line has the error and its stack.

## Reading the logs in colour

The stored log stays JSON, so it can be searched and shipped. To read it, pipe it through the
viewer, which shows each line the same way the development console does:

```
[2026-12-09 10:12:06.200] WARN: voice.tool_call  check-availability → failed 1312ms call sv-3f1c9  req 0192…a4  org 0192…de
[2026-12-09 10:12:06.190] ERROR: voice tool call failed  req 0192…a4  org 0192…de
    err: { "message": "Connection terminated unexpectedly", "stack": … }
```

- **Level in colour:** info green, warn yellow, error red, fatal on a red background.
- **The event in bold cyan**, then what happened in a few words: a request's method, URL,
  status and time, a tool call's outcome, an external call's result.
- **Status and time in colour:** a 4xx yellow, a 5xx red, 500 ms or more yellow, a second or
  more red. A tool outcome other than `ok` or `refused` is red.
- **The ids last, dimmed:** `req`, `org`, `user` and role, to copy into a search.
- Anything else (an error and its stack, a slow query's SQL, audit metadata) is printed
  underneath the line.

Commands, from the repository root:

```sh
# Follow the live output
<command that prints the API's output> | pnpm --filter @clinicai/api logs:pretty

# Only one request: filter the JSON first, then make it readable
grep '"requestId":"<id>"' api.log | pnpm --filter @clinicai/api logs:pretty

# Only one phone call
grep '"callId":"<Sarvam call id>"' api.log | pnpm --filter @clinicai/api logs:pretty

# Only warnings and worse
pnpm --filter @clinicai/api logs:pretty --minimumLevel warn < api.log
```

Times are shown in the timezone of the machine running the viewer. The look is defined once,
in `apps/api/pino-pretty.config.cjs`, and used by both the viewer and the development console.

`pino-pretty` is a development dependency, so the viewer runs wherever the repository is
installed with its dev dependencies (a developer's machine). Running it on the production
instance itself needs it installed there, which is a deployment decision.

## Adding a line

- Use `logger` from `apps/api/src/common/logger.js`, or `req.log` inside a request. Never
  `console`.
- Give it an `event` with a fixed dotted name, and ids as fields.
- A change to data does not need a new line: `audit.record` already writes one after commit.
- Pick the level by what someone should do: `info` for what happened, `warn` for something
  refused or slow, `error` for our failure, `fatal` only before the process exits.
- Add the event to this page.

## Not covered here

Where the logs are shipped, how long they are kept and which events raise an alert are
infrastructure decisions for the deployment (see `deployment.md`). Errors in the browser
dashboards are not sent to the server yet: see the error boundary in each web app.
