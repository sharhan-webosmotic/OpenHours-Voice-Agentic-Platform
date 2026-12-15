# Sarvam agent configuration sheet

A sheet to work from while configuring one clinic's Sarvam agent by hand. It is read from the
code as merged to `main` at `9ffb2a4` (2026-11-04), not from memory. If the code changes, this
sheet is wrong until it is updated.

Companion documents:

- `docs/operations/first-real-call.md`: the runbook, the call script and what to check afterwards
- `docs/sarvam-contract.md`: what Sarvam documents, and what it does not
- `docs/features/voice-tools.md`: why the tools behave as they do

**Every item marked UNKNOWN or UNCONFIRMED is something the first configuration tests rather
than follows.** They are collected in the last section.

## 0. The values you need before starting

| Value               | Where it comes from                                                      | Used in                                   |
| ------------------- | ------------------------------------------------------------------------ | ----------------------------------------- |
| `<api host>`        | The tunnel's public HTTPS host, for example `abc123.ngrok-free.app`      | Every URL below                           |
| `<tool secret>`     | Admin console, clinic page, Sarvam mapping. Shown once when generated    | The `Authorization` header of all 6 tools |
| `<webhook secret>`  | The same place, shown once beside the tool secret. A **different** value | The webhook URL path                      |
| `<organisation id>` | The clinic page URL in the admin console                                 | Webhook `metadata` (cross-check only)     |
| The rendered prompt | Clinic page, "Master prompt", or `pnpm prompt:render "<clinic name>"`    | The agent's instructions in Sarvam        |

From v4 the prompt uses three of Sarvam's own call variables: `@current_day`, `@current_date`
and `@current_time`, filled by Sarvam at the start of every call. Pasted text is only words, so
after pasting, delete each of the three and insert it again by typing `@` and choosing it from
the list, so that it becomes a variable. On the first test call, ask the agent the date and the
time, to confirm Sarvam fills them in India time.

If either secret was not copied when it was shown, regenerate it from the console. Regenerating
the tool secret breaks every tool in an agent that still holds the old one. Regenerating the
webhook secret breaks the webhook URL in the deployment that still holds the old one.

## 1. What is the same for all six tools

| Item             | Value                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------- |
| URL              | `https://<api host>/voice/tools/<tool>`                                                |
| Method           | `POST`                                                                                 |
| Auth header      | `Authorization: Bearer <tool secret>` (Sarvam auth type "bearer")                      |
| Content type     | `Content-Type: application/json`. The body is JSON, at most 100 kb                     |
| Clinic identity  | **Never in the body.** The clinic is resolved from the secret alone                    |
| Rate limit       | 600 calls a minute per clinic, 3,000 a minute per source address before authentication |
| Not checked here | The source-address allow-list. It guards the webhook only, not the tools               |

The scheme word `Bearer` is matched case-insensitively. The value must follow a single space.
Anything else (no header, another scheme, a wrong or revoked secret, a suspended agent or
clinic) is the same 401.

### The response, for every tool

```json
{ "ok": true, "message": "A whole sentence.", "data": {} }
```

| Field     | Type             | Tell the agent                                                                                                                        |
| --------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `message` | string           | **Say this to the caller.** It is always a complete, speakable sentence, including on a refusal. Often it is the next question to ask |
| `ok`      | boolean          | `false` means nothing was done. Do not say anything was booked, moved or cancelled. Follow `message`, which says what is needed       |
| `data`    | object or `null` | For reasoning only, never to be read out. `null` whenever `ok` is `false`. Per-tool fields are below                                  |

Status codes:

| Status | When                                                     | Body                                                                              |
| ------ | -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 200    | Every answer, including refusals and unexpected failures | The envelope above                                                                |
| 401    | The secret does not authenticate                         | `{ "ok": false, "message": "This voice agent is not authorised.", "data": null }` |
| 429    | A rate limit is exceeded                                 | `{ "ok": false, "message": "Too many requests.", "data": null }`                  |

Three 200 refusals tell you the configuration, not the caller, is wrong:

| `message`                                                                | Meaning                                                                                 |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `The request is invalid.`                                                | The body failed validation: a wrong field name, a wrong type, a bad date or time format |
| `Sorry, I did not catch that. Could you say it again?`                   | The body was not valid JSON, or was over the size limit                                 |
| `I am not able to do that right now. I can have somebody call you back.` | An unexpected server failure. The API log has the cause as "voice tool call failed"     |

### What the model is given back: step 3 of every tool

Sarvam does not hand the model the response body. It hands it only what step 3 of the tool
editor, "Send fields from the API response to the agent", says. **Left empty, the model is told
"Request completed successfully." and nothing else.** That was the cause of every invented time,
date and booking on the calls of 2026-11-23 and 2026-11-24: the API answered correctly each
time, and the model never saw it. The Log Analyser shows it as the tool call's
"Message To Llm".

Every tool's step 3 is set to the same template, inserting each field with `@`:

```
ok: @ok. @message
```

`message` is written to carry everything the agent may say: the day and free times, the fees
and the clinic's FAQs, a refusal and what to ask next. That is deliberate, so no list field has
to be passed. `check-availability` may also add ` Date to send to book: @data.date` if the
picker offers nested fields. The editor's Send button cannot test a tool whose `callerNumber`
is the User identifier: outside a call it is `null`.

### Where each body field comes from

Two fields come from Sarvam's **call context**, never from what was said. Everything else comes
from the conversation.

| Field           | Source                                                    | Rule                                                                                                                                                                                                                                                                                                                                                  |
| --------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `callerNumber`  | Call context: **User Identifier** (the caller's own line) | Must be templated in from the call context. Never filled by the model. It is the only thing that identifies a patient                                                                                                                                                                                                                                 |
| `callId`        | Call context: **Interaction ID**, if used at all          | Only meaningful together with `toolCallId`. See the warning under `book`                                                                                                                                                                                                                                                                              |
| everything else | The conversation                                          | `date` as the caller's own word (`today`, `tomorrow`, `monday` to `sunday`) or `YYYY-MM-DD`, and `time` as `HH:MM` (24-hour), both in the **clinic's local time**. The API resolves the word on the clinic's calendar and converts to UTC, never the agent. A weekday means the next one, never today. Every reply names the weekday and date it used |

`callerNumber` may arrive in any common format (`+919876543210`, `09876543210`, `98765 43210`).
It is normalised with India as the default region. If it is missing or unusable, the caller is
treated as new: nothing is looked up, moved or cancelled.

## 2. The six tools

### 2.1 `clinic-info`

`POST https://<api host>/voice/tools/clinic-info`

Request body:

| Field          | Type   | Required | Values                                                                              | Source                            |
| -------------- | ------ | -------- | ----------------------------------------------------------------------------------- | --------------------------------- |
| `topic`        | string | no       | `hours`, `address`, `services`, `fees`, `visit_fee`, `general` (default `general`)  | Conversation                      |
| `callerNumber` | string | no       | Read only for `visit_fee`                                                           | **Call context: User Identifier** |
| `fullName`     | string | no       | Read only for `visit_fee`, on a line several patients share                         | Conversation                      |
| `newPatient`   | string | no       | Read only for `visit_fee`: `yes` when the caller said it is for someone new         | Conversation                      |
| `angiography`  | string | no       | Read only for `visit_fee`: `yes` or `no` if the caller said. Leave out if not asked | Conversation                      |

Example:

```json
{ "topic": "hours" }
```

Response `data` (when `ok` is `true`):

| Field            | Type                                                                                 | Tell the agent                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `name`           | string                                                                               | The clinic's name                                                                                                            |
| `timeZone`       | string, IANA (for example `Asia/Kolkata`)                                            | Ignore. Times it sends and receives are already clinic-local                                                                 |
| `address`        | string or `null`                                                                     | `null` means not known. Do not invent one                                                                                    |
| `hoursCollected` | boolean                                                                              | If `false`, the clinic's hours are **not known**. Never say the clinic is closed on that basis. Offer a call back            |
| `hours`          | array of `{ weekday: "MONDAY".."SUNDAY", opensAtMinute: int, closesAtMinute: int }`  | Minutes from local midnight. A weekday with no entry is a weekly off, but only if `hoursCollected` is `true`                 |
| `services`       | array of `{ id: uuid, name: string, durationMinutes: int, priceMinor: int or null }` | `id` can be passed as `serviceId` to the availability and booking tools. `priceMinor` is in paise (divide by 100 for rupees) |
| `faqs`           | array of `{ question: string, answer: string }`                                      | The clinic's own answers. Use them as written                                                                                |

The `message` per topic, which is what the model actually receives (see section 1):

- `hours`: every weekday, with each break said as closed
- `address`: the address
- `services`: each service with its length and no fee, "Heart check-up, 45 minutes". A fee
  is said only when the caller asks for one (client feedback, 2026-12-09)
- `services` lists the clinic's consultations as ONE entry, "Consultation, for a first visit or
  a follow-up", never their tiers (client requirements, 2026-12-10)
- `fees`: each service that is not a consultation with its fee in rupees, "ECG, ₹500", then a
  sentence that the consultation fee depends on whether it is a first visit or a follow-up. A
  price nobody set is said as "fee not listed", never as free. Call it only when the caller
  asks about cost
- `visit_fee`: THIS caller's consultation fee, from their own line and the clinic's Services
  page. A first visit's fee comes with its advance and "Any tests the doctor suggests are
  charged separately." Unasked, both fees are said: "₹6,000, or ₹7,000 with an angiography".
  A patient with no completed visit hears that reception will confirm the fee. Call it only
  when the caller asks what the consultation costs. No price is ever in the prompt
- `general`: the clinic's name, the services (without fees), the address, and every FAQ as
  written
- a service the clinic keeps off the lists (D-039, such as Panchakarma) is in none of these,
  neither its name nor its fee, and a doctor who offers only such services is not named

Every topic ends with today's weekday, date and time.

Example response:

```json
{
  "ok": true,
  "message": "monday: 09:00 to 13:00 and 16:00 to 20:00; tuesday: 09:00 to 13:00",
  "data": {
    "name": "Sunrise Dental",
    "timeZone": "Asia/Kolkata",
    "address": "12 MG Road, Pune, Maharashtra, 411001",
    "hoursCollected": true,
    "hours": [
      { "weekday": "MONDAY", "opensAtMinute": 540, "closesAtMinute": 780 },
      { "weekday": "MONDAY", "opensAtMinute": 960, "closesAtMinute": 1200 },
      { "weekday": "TUESDAY", "opensAtMinute": 540, "closesAtMinute": 780 }
    ],
    "services": [
      {
        "id": "0192f0a1-0000-7000-8000-000000000001",
        "name": "Consultation",
        "durationMinutes": 30,
        "priceMinor": 50000
      }
    ],
    "faqs": [{ "question": "Is there parking?", "answer": "Yes, in the basement." }]
  }
}
```

### 2.2 `lookup-patient`

`POST https://<api host>/voice/tools/lookup-patient`

Request body:

| Field          | Type   | Required | Source                            |
| -------------- | ------ | -------- | --------------------------------- |
| `callerNumber` | string | no       | **Call context: User Identifier** |
| `fullName`     | string | no       | Conversation, once asked          |

Example:

```json
{ "callerNumber": "+919876543210" }
```

Response `data`:

| Field       | Type    | Tell the agent                                                                                                                                                                                                                             |
| ----------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `found`     | boolean | `true`: the caller's line has exactly one matching record. Proceed. The stored name is never returned, and never said                                                                                                                      |
| `needsName` | boolean | `true`: ask for the full name (the `message` does), then call this tool again with `fullName` added                                                                                                                                        |
| `upcoming`  | array   | Only when `found` is `true`: the caller's upcoming appointments, each `{ appointmentId, date, day, time, spoken }`. The `message` reads them out by day and time. The agent never sees this field (step 3 sends `@ok` and `@message` only) |

When the line is found, the `message` reads the caller's upcoming bookings back, by day and time
only: "Thank you. I can see an appointment on Wednesday 25 November at 10:00 AM." No service,
doctor or name is said. The agent confirms that booking with the caller before moving or
cancelling it.

When the name does not settle whose bookings they are (it matches nobody, several people, only
a first name several records share, or a record with nothing booked) and the number has
bookings, the `message` reads back **every upcoming booking on the number**, by day and time,
and asks which one (D-025): "Thank you. I can see appointments on this number on Thursday 26
November at 11:00 AM and on Friday 27 November at 5:30 PM. Which one are you calling about?"
`data` then carries `onThisNumber: true`. Names are never read out.

`found: false, needsName: false` means a new caller whose name is already given. Proceed as a
new patient. Several records on one line with nothing booked returns `needsName: true`, and the
names are never listed.

```json
{
  "ok": true,
  "message": "Could I take your full name, please?",
  "data": { "found": false, "needsName": true }
}
```

### 2.3 `check-availability`

`POST https://<api host>/voice/tools/check-availability`

Request body:

| Field         | Type   | Required | Source                                                                                                                                                            |
| ------------- | ------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `date`        | string | **yes**  | The caller's word (`today`, `tomorrow`, a weekday), or `YYYY-MM-DD`. Prefer the word: the agent has no calendar                                                   |
| `doctorId`    | uuid   | no       | A previous tool's `data`                                                                                                                                          |
| `doctorName`  | string | no       | Conversation                                                                                                                                                      |
| `serviceId`   | uuid   | no       | `clinic-info` `services[].id`                                                                                                                                     |
| `serviceName` | string | no       | The caller's words for the visit: `first visit`, `follow-up`, `ECG`. Send it on every call: a clinic with several services refuses without it, naming the choices |

| `consultation` | string | no | `yes` when the caller wants a consultation. The server picks first visit or follow-up (client requirements, 2026-12-10) |
| `angiography` | string | no | `yes` or `no` if the caller said. Leave out if not asked |
| `callerNumber` | string | no | **Call context: User Identifier**. Read only for a consultation, whose length depends on which one it is |
| `fullName` | string | no | Conversation. Read only for a consultation, on a line several patients share |
| `newPatient` | string | no | `yes` when the caller said it is for someone new. Read only for a consultation |

A slot list names nobody. For anything but a consultation the caller's line is not read. Send
an id when one is known, otherwise the name the caller used. If neither is sent, the clinic's
only doctor or service is used, and the agent is asked which one when there is more than one.

```json
{ "date": "tomorrow", "consultation": "yes" }
```

Response `data` when there are free slots:

| Field    | Type                                             | Tell the agent                                                       |
| -------- | ------------------------------------------------ | -------------------------------------------------------------------- |
| `date`   | string `YYYY-MM-DD`                              | The day checked. Send it to `book` as `date`                         |
| `day`    | string                                           | The day as it is said: "Wednesday 25 November"                       |
| `today`  | string `YYYY-MM-DD`                              | The clinic's today                                                   |
| `now`    | string `HH:MM`                                   | The clinic's time now                                                |
| `slots`  | array of `{ label: "HH:MM", spoken: "5:00 PM" }` | Offer **only** these. Say `spoken`, send `label` to `book` as `time` |
| `reason` | `null`                                           |                                                                      |

There are no UTC instants and no ids in this reply. On 2026-11-24 the agent read the UTC
instants that used to sit beside each label (`11:30Z` for 17:00) and offered a caller
"11 AM and 2 PM", a time in the clinic's break. Send `serviceName` to `book`, as here.

When the day has nothing free, `ok` is still `true`, `slots` is `[]`, and `reason` is one of
`HOURS_NOT_COLLECTED`, `CLINIC_CLOSED`, `DOCTOR_NOT_WORKING`, `DAY_IN_THE_PAST`,
`BEYOND_MAXIMUM_ADVANCE`, or another value meaning simply fully booked. The `message` already
says the right thing. `HOURS_NOT_COLLECTED` is never "closed".

**A service kept off the lists (D-039, 2026-12-15).** A service such as Panchakarma is found only
when the caller says its whole name, so the prompt must never mention it first. Send its name as
`serviceName` and it is checked and booked like any other service, with its own doctor. Do not
ask the report questions for it: the booking records blood report and angiography as No.

When the doctor or service cannot be resolved, `ok` is `false` and `message` is the question to
ask ("Which doctor would you like to see?").

The doctor is asked for only when there is a choice (client feedback, 2026-12-11). A clinic
with one doctor, or one doctor who offers the service asked for, books that doctor without the
question. With several who offer it, the question names only those: "Which doctor would you like
to see for Echo: Dr Asha Rao or Dr Vikram Shah?". The agent sends the caller's answer as
`doctorName` to this call and to `book`. When no doctor offers it, the `message` says so and
offers a call back.

```json
{
  "ok": true,
  "message": "On Wednesday 25 November there are free times between 10:15 AM and 12:45 PM, and between 5:00 PM and 7:45 PM. Offer only these. Which time would you like?",
  "data": {
    "date": "2026-11-25",
    "day": "Wednesday 25 November",
    "today": "2026-11-24",
    "now": "10:23",
    "slots": [{ "label": "10:15", "spoken": "10:15 AM" }],
    "reason": null
  }
}
```

### 2.4 `book`

`POST https://<api host>/voice/tools/book`

Request body:

| Field          | Type           | Required | Source                                                                                                                                                                                    |
| -------------- | -------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `callerNumber` | string         | no       | **Call context: User Identifier**                                                                                                                                                         |
| `phone`        | string         | no       | Conversation: a number the caller GAVE. With a withheld line it is the record's number; otherwise, if different, it is kept as the record's contact number and never searched             |
| `newPatient`   | string         | no       | `yes` only after the caller says the booking is for someone new (see below)                                                                                                               |
| `fullName`     | string         | no       | Conversation, in English letters. Parameter description: "The patient's full name in English letters, never Devanagari". Required for a new caller, and for a line several patients share |
| `date`         | string         | **yes**  | The `date` from the `check-availability` reply, or the caller's word                                                                                                                      |
| `time`         | string `HH:MM` | **yes**  | A `label` from `check-availability`                                                                                                                                                       |
| `doctorId`     | uuid           | no       | `check-availability` `data.doctorId`                                                                                                                                                      |
| `doctorName`   | string         | no       | Conversation, if no id                                                                                                                                                                    |
| `serviceId`    | uuid           | no       | `check-availability` `data.serviceId`                                                                                                                                                     |
| `serviceName`  | string         | no       | The same value as sent to `check-availability`                                                                                                                                            |
| `consultation` | string         | no       | `yes` for a consultation, as sent to `check-availability`. The server picks the service                                                                                                   |
| `angiography`  | string         | no       | `yes` or `no` if the caller said. Leave out if not asked. Decides the consultation and is kept for the desk                                                                               |
| `bloodReport`  | string         | no       | `yes` or `no`: whether the patient is bringing a blood report. Leave out if not asked                                                                                                     |
| `otherReports` | string         | no       | Which other reports they are bringing, in the caller's words. Up to 500 characters                                                                                                        |
| `area`         | string         | no       | A NEW caller's area, as said. Kept only on a new record                                                                                                                                   |
| `city`         | string         | no       | A NEW caller's city, as said. Kept only on a new record                                                                                                                                   |
| `callId`       | string         | no       | Call context: Interaction ID. **Leave out** for now, see below                                                                                                                            |
| `toolCallId`   | string         | no       | **Leave out.** No known source                                                                                                                                                            |

Optional header: `Idempotency-Key`, up to 200 printable characters.

```json
{
  "callerNumber": "+919876543210",
  "fullName": "Asha Rao",
  "date": "2026-11-10",
  "time": "10:00",
  "doctorId": "0192f0a1-0000-7000-8000-0000000000d1",
  "serviceId": "0192f0a1-0000-7000-8000-000000000001"
}
```

Response `data`:

| Field           | Type    | Tell the agent                                                                                                                  |
| --------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `appointmentId` | uuid    | Keep it for the rest of the call. Pass it to `reschedule` or `cancel` if the caller changes their mind                          |
| `startAt`       | ISO UTC | Ignore. Say the time the caller chose, which `message` already does. Never say it is booked or confirmed: reception confirms it |
| `endAt`         | ISO UTC | Ignore                                                                                                                          |
| `replayed`      | boolean | `true`: this exact booking already existed and nothing new was made                                                             |

```json
{
  "ok": true,
  "message": "Your request for Tuesday 10 November at 10 AM has been sent to the reception. They will call you to confirm it.",
  "data": {
    "appointmentId": "0192f0a1-0000-7000-8000-0000000000a1",
    "startAt": "2026-11-10T04:30:00.000Z",
    "endAt": "2026-11-10T05:00:00.000Z",
    "replayed": false
  }
}
```

A refused booking (slot taken, too little notice, unknown doctor, missing name or number) is
`ok: false` with the question or explanation in `message`. Nothing is created, including the
new patient's record.

**One line, more than one person.** A phone number is not unique: a family shares one. A
booking finds the patient by the caller's line and the name. A surname the recogniser spelt
another way, with the same first name, is the same person. When the line already has patients
and the name matches none of them, the booking is refused with "Is this appointment for someone
new, or for a patient already registered on this number?…", and a second record is made only
when the call is repeated with `newPatient: "yes"`. Stored names are never said.

A different number the caller gives (`phone`) is saved as the patient's **contact number**:
staff see it, and the clinic can ring the patient on it. It is never used to find anybody, so
calling from it does not reach the record. The voice agent never edits an existing record, so
a contact number given for a patient already on record is not saved.

In Sarvam, the `book` tool's body needs `phone` and `newPatient` as fields the agent fills
("Let the agent decide"), beside `callerNumber` (User identifier), `fullName`, `date`, `time`
and `serviceName`.

**The consultation fields (2026-12-10).** Add `consultation`, `angiography`, `bloodReport`,
`otherReports`, `area` and `city` to `book` as fields the agent fills. Add `consultation`,
`angiography`, `newPatient` and `fullName` to `check-availability` the same way, and
`callerNumber` as User identifier. Add `callerNumber` (User identifier) and `fullName`,
`newPatient` and `angiography` (agent fills) to `clinic-info`, and `visit_fee` to its `topic`
values. A yes or no that was not asked is left out, never sent as "no": a stored "no" means
the patient said no. The answers are patient data and are never logged.

**Warning on duplicate protection.** A retried call is recognised as a replay only when the
body carries **both** `callId` and `toolCallId`, or when the `Idempotency-Key` header is set.
Do **not** configure a fixed `Idempotency-Key` header or a fixed `toolCallId` in Sarvam: every
later booking for that clinic would be answered as a replay of the first, and nothing new would
be booked. Sarvam is not known to supply a per-invocation id (UNKNOWN), so for the first calls
leave all three out.

**Sarvam does repeat a `book` request (observed 2026-11-25).** One tool call reached the API
twice, about ten seconds apart, with no id. Without a key, a repeat is now recognised by what it
asks for: a patient who already holds the same doctor at the same minute is answered with that
booking, marked `replayed`, and nothing new is written. The cost of having no key is now only
that a repeat which changes the name or the time is a new request, which is what it would be
anyway.

### 2.5 `reschedule`

`POST https://<api host>/voice/tools/reschedule`

Request body:

| Field                  | Type           | Required | Source                                                                                                                      |
| ---------------------- | -------------- | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| `callerNumber`         | string         | no*      | **Call context: User Identifier**. *Without it, nothing can be moved                                                        |
| `appointmentId`        | uuid           | no       | **Do not define this parameter in Sarvam.** The model cannot see ids and invents one. A value that is not a uuid is ignored |
| `fullName`             | string         | no       | Conversation. Only breaks a tie the day and time leave                                                                      |
| `currentDate`          | string         | no       | The **old** booking's day, as `lookup_patient` read it ("Thursday 26 November"). Add it in Sarvam                           |
| `currentTime`          | string         | no       | The **old** booking's time ("11:00 AM"), when two fall on one day. Add it in Sarvam                                         |
| `date`                 | string         | **yes**  | The new day: the caller's word, or `YYYY-MM-DD`                                                                             |
| `time`                 | string `HH:MM` | **yes**  | The new time, ideally a `label` from `check-availability`                                                                   |
| `callId`, `toolCallId` | string         | no       | Accepted and **not used**. Leave out                                                                                        |

```json
{
  "callerNumber": "+919876543210",
  "currentDate": "Thursday 26 November",
  "currentTime": "11:00 AM",
  "date": "Saturday 28 November",
  "time": "5:00 PM"
}
```

Response `data`:

| Field           | Type    | Tell the agent         |
| --------------- | ------- | ---------------------- |
| `appointmentId` | uuid    | Keep it, as for `book` |
| `startAt`       | ISO UTC | Ignore                 |
| `endAt`         | ISO UTC | Ignore                 |

Only upcoming bookings on the caller's own line can be moved, whoever on the line they belong
to (D-025). `currentDate`, then `currentTime`, then `fullName` narrow them, and the booking is
moved only when exactly one is left. With none on the line, or an `appointmentId` that is not
one of them, the answer is a call-back offer. A `currentDate` with no booking is answered "I
cannot see an appointment on this number on …", followed by the days there are. More than one
left is answered "There is more than one appointment on this number, on … Which one should I
change?". A value that is not a uuid (on 2026-11-25 the model sent the placeholder
`current_appointment_id`, and the move was refused) is treated as no `appointmentId` at all.

A time the clinic cannot take (closed, past, too soon, taken) is refused with `ok: false`, the
appointment is left where it was, and the `message` names the times still free that day:
"The appointment has not been moved yet. That time is no longer available. On Tuesday 24
November there are free times between 5:00 PM and 7:45 PM. …" `book` answers a refused time
the same way.

**A confirmed appointment moves within 7 days (D-036, 2026-12-10).** Once reception has
confirmed a booking, it can move only to a later time, up to the seventh day after the day it
was confirmed for, counted from that first confirmation however often it is moved. Anything
else is refused with `ok: false` and "The appointment has not been moved yet. As per the clinic
policy, I can move this appointment only to a later time, up to Tuesday 29 December. I will not
be able to move it after that date. If you like, I can move it to another day up to Tuesday 29
December." The agent says it as it is and offers a day within the window. Nothing is said about
refunds. A booking the agent made that reception has not confirmed yet has no such limit.

### 2.6 `cancel`

`POST https://<api host>/voice/tools/cancel`

Request body:

| Field                  | Type   | Required | Source                                                                   |
| ---------------------- | ------ | -------- | ------------------------------------------------------------------------ |
| `callerNumber`         | string | no*      | **Call context: User Identifier**. *Without it, nothing can be cancelled |
| `appointmentId`        | uuid   | no       | **Do not define it in Sarvam**, as for `reschedule`                      |
| `fullName`             | string | no       | Conversation. Only breaks a tie, as for `reschedule`                     |
| `currentDate`          | string | no       | The booking's day, as for `reschedule`. Add it in Sarvam                 |
| `currentTime`          | string | no       | The booking's time, as for `reschedule`. Add it in Sarvam                |
| `reason`               | string | no       | Conversation, at most 500 characters. Tell the agent: no symptoms here   |
| `callId`, `toolCallId` | string | no       | Accepted and **not used**. Leave out                                     |

```json
{ "callerNumber": "+919876543210", "reason": "The patient asked to cancel" }
```

Response `data`:

| Field           | Type   | Tell the agent            |
| --------------- | ------ | ------------------------- |
| `appointmentId` | uuid   | The cancelled appointment |
| `cancelled`     | `true` |                           |

Picked the same way as for `reschedule`.

## 3. The webhook

| Item     | Value                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------ |
| Where    | The **deployment's** `webhook_config.url`, not a tool                                                              |
| URL      | `https://<api host>/webhooks/sarvam/<webhook secret>`                                                              |
| Secret   | The whole last path segment, as shown in the console. 20 to 200 characters. Nothing in the query string, no header |
| Method   | `POST`, JSON body, at most 1 MB                                                                                    |
| Metadata | `webhook_config.metadata`: `{ "clinic_id": "<organisation id>" }`                                                  |

The URL is a credential. It is redacted from the API's own request log, but anything else that
sees the URL (the tunnel's inspector, for one) sees the secret.

What we answer:

| Status | Body                                                     | When                                                                                                                                               |
| ------ | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200    | `{ "ok": true, "received": true, "eventId": "<uuid>" }`  | Stored for the first time, and a job enqueued                                                                                                      |
| 200    | `{ "ok": true, "received": false, "eventId": "<uuid>" }` | The same `interaction_id` was already stored. Nothing new happens                                                                                  |
| 200    | `{ "ok": false, "received": false }`                     | The body failed validation, or could not be read. **Not stored.** Logged as "webhook refused: body failed validation" with the failing field paths |
| 404    | problem+json                                             | Unknown secret, suspended agent or clinic, or a source address not on the allow-list. All look the same                                            |
| 429    | problem+json                                             | More than 600 requests a minute from one address                                                                                                   |

What we do with each field of Sarvam's payload:

| Field                                             | Required | What happens to it                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interaction_id`                                  | **yes**  | The deduplication key and the call's provider id. Printable ASCII, at most 200. Used later to fetch the recording and to verify the call                                                                                                                                                                                                                                                           |
| `user_phone_number`                               | no       | Normalised to E.164 and stored as the call's caller. If exactly one patient has that number, the call is linked to them. Unusable becomes empty                                                                                                                                                                                                                                                    |
| `agent_phone_number`                              | no       | Normalised and stored as the number dialled. Parsed for routing but **not used** to choose the clinic                                                                                                                                                                                                                                                                                              |
| `deployment_id`                                   | no       | Parsed, **not used**. The clinic comes from the URL secret                                                                                                                                                                                                                                                                                                                                         |
| `app_id`, `app_version`                           | no       | Validated, **not used**. The recording fetch uses the app id saved in our console                                                                                                                                                                                                                                                                                                                  |
| `duration`                                        | no       | Seconds, number or numeric string. Above 0 marks the call `COMPLETED`, otherwise `MISSED`                                                                                                                                                                                                                                                                                                          |
| `start_datetime`, `end_datetime`                  | no       | Parsed as dates. An unparseable value is stored as empty, never as a wrong date                                                                                                                                                                                                                                                                                                                    |
| `interaction_transcript[]`                        | no       | Each turn's `role` maps `assistant`/`agent`/`bot` to Agent, `user`/`caller`/`customer` to Caller, anything else to Other. `en_text` is stored, `indic_text` only when there is no English. Empty turns are dropped. Up to 2,000 turns                                                                                                                                                              |
| `metadata.clinic_id`                              | no       | Cross-check only. A mismatch with the secret's clinic is logged and ignored                                                                                                                                                                                                                                                                                                                        |
| `final_agent_variables`, `output_agent_variables` | no       | The agent's output variables, read from either: `call_summary` (the call sheet's summary), `user_name` or `caller_name` (the name said on the call), and `needs_attention` (`yes` flags the call, anything else does not) with `attention_reason` (why, up to 300 characters) for a call the agent could not handle (D-037). Text only, whitespace collapsed. A later delivery never clears a flag |
| `attempt_id`                                      | no       | Its presence marks the call as outbound                                                                                                                                                                                                                                                                                                                                                            |
| `status`, `failure_reason`                        | no       | Validated, **not used**                                                                                                                                                                                                                                                                                                                                                                            |
| any other field                                   | no       | Ignored by the parser                                                                                                                                                                                                                                                                                                                                                                              |

The **whole raw body** is stored unaltered in `webhook_events.payload`, so every field above,
used or not, can be compared against the contract afterwards. A job then creates the call and
its transcript, and a second job copies the recording into our bucket and checks the
interaction against Sarvam's interactions list (needs the three `SARVAM_*` credentials below).

## 4. Environment for a tunnelled run

The tunnel (ngrok, cloudflared or similar) forwards public HTTPS to the API on this machine.
Only the API needs to be reachable from outside. The dashboards stay on `localhost`.

```dotenv
NODE_ENV=development
PORT=3000
LOG_LEVEL=info
DATABASE_URL=postgresql://app_user:<password>@127.0.0.1:5432/clinicai
JWT_SECRET=<at least 32 characters, random>

# The tunnel is exactly one proxy hop in front of the API.
TRUST_PROXY=1

# Choose EXACTLY ONE of these two. The API refuses to start with neither or both.
SARVAM_WEBHOOK_SOURCE_IPS=4.213.167.70,35.154.84.150
# SARVAM_WEBHOOK_IP_CHECK_DISABLED=true

# Needed by the recording copy and the call verification, not by the tools or the webhook.
SARVAM_API_KEY=<workspace API key>
SARVAM_ORG_ID=<org id>
SARVAM_WORKSPACE_ID=<workspace id>
# SARVAM_ANALYTICS_BASE_URL defaults to https://apps.sarvam.ai/api/analytics

# Recordings. Local SeaweedFS shown. For R2, use its endpoint and AWS_REGION=auto.
S3_ENDPOINT=http://127.0.0.1:8333
AWS_REGION=ap-south-1
S3_FORCE_PATH_STYLE=true
AWS_ACCESS_KEY_ID=<key>
AWS_SECRET_ACCESS_KEY=<secret>
RECORDINGS_BUCKET=clinicai-recordings

# Only for the dashboards on plain-HTTP localhost.
COOKIE_SECURE=false
CORS_ALLOWED_ORIGINS=http://localhost:5173,http://localhost:5174
```

Ports, the database URL and the dashboard origins above are examples. Use your local values.

**Why `TRUST_PROXY=1` and not the default `false`.** Behind a tunnel every request reaches the
API from the tunnel's local agent, so with `false` the API sees `127.0.0.1` as the source of
every webhook, the allow-list refuses them all with a 404, and the log says "webhook refused:
source address is not allow-listed" with `address: 127.0.0.1`. With `1`, the API takes the
right-most `X-Forwarded-For` entry, which is the one the tunnel appended: Sarvam's real address.
`true` is refused at startup, because it would let a caller choose its own address.

**Only set `1` while all traffic comes through the tunnel.** With `TRUST_PROXY=1`, anybody who
can reach the port directly can write any address into `X-Forwarded-For` and pass the
allow-list. Do not expose the API's port another way during the run.

**Which webhook choice to start with.** Start with the allow-list on. Whether those two
addresses apply to webhooks is UNKNOWN, and that is exactly what this run can show. If the call's
webhook is refused with a 404 and the log names an address that is not `127.0.0.1`, that address
is the answer: write it down, then switch to `SARVAM_WEBHOOK_IP_CHECK_DISABLED=true` (and remove
the list) as `first-real-call.md` step 10 describes. If the log says `127.0.0.1`, the problem is
`TRUST_PROXY`, not Sarvam.

The tool endpoints do not use the allow-list, so they work either way.

## 5. What is UNKNOWN: testing, not following

From `docs/sarvam-contract.md` and the code. Each of these is what the first configuration
finds out.

| #   | Item                                                                                                          | Status                                             | What the run shows                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The exact request an API tool sends: how the body is templated and how call-context variables are substituted | UNKNOWN (contract Q3)                              | Whether the bodies in section 2 arrive as written. `The request is invalid.` spoken on a call means they do not                  |
| 2   | The syntax for inserting **User Identifier** into a tool body, and the number's format                        | UNKNOWN (Q3)                                       | Whether `callerNumber` arrives at all. If not, every caller is treated as new and nothing can be moved or cancelled              |
| 3   | Whether the bearer header is sent exactly as `Authorization: Bearer <secret>`                                 | Documented as an option, exact request UNKNOWN     | A 401 on every tool. The fallback (secret in the path) needs a code change                                                       |
| 4   | What the agent does on a 401, a 429 or a timeout                                                              | UNKNOWN (Q3)                                       | What the caller hears when a tool fails outright                                                                                 |
| 5   | Whether a tool receives a per-invocation id, and whether Sarvam retries a tool call                           | UNKNOWN                                            | Sarvam does repeat a `book` (2026-11-25). A repeat for the same patient, doctor and minute is answered as a replay (section 2.4) |
| 6   | Whether a tool receives the dialled number or deployment metadata                                             | UNKNOWN (Q4)                                       | Nothing on this run depends on it: one agent per clinic is the design                                                            |
| 7   | Response templates: how our JSON is turned into what the agent says and uses                                  | Documented as existing, syntax not in the contract | Whether `message` is spoken and `data` is visible to the model                                                                   |
| 8   | Whether the webhook is signed                                                                                 | Nothing documented (Q1)                            | Look for any signature header on the stored request. We do not check one                                                         |
| 9   | Whether the published source addresses apply to webhooks                                                      | UNKNOWN (Q1)                                       | Section 4: the address in the log                                                                                                |
| 10  | Whether webhooks are retried, and what counts as success                                                      | UNKNOWN (Q2)                                       | Repeat deliveries show as `received: false`. We always answer 200 except for the 404 cases                                       |
| 11  | The webhook payload as actually sent: date format of `start_datetime`, the `role` values, `duration`'s type   | Fields documented, formats not                     | Compare `webhook_events.payload` against section 3. The adapter's test fixture is synthetic until then                           |
| 12  | Whether the interactions list cleanly omits an unknown id                                                     | UNCONFIRMED (contract section 7)                   | `first-real-call.md` step 12. A call marked "Sarvam has no record" is a reason to look, not proof of forgery                     |
| 13  | `phone_numbers[]` against `agent_phone_number` in the deployment's `connection_configs`                       | Doc inconsistency (Q8)                             | Which one the dashboard or API accepts                                                                                           |
| 14  | Pausing a deployment by API                                                                                   | UNKNOWN (Q8)                                       | Rollback may mean deleting the deployment                                                                                        |

A caller with more than one upcoming appointment can move or cancel one by voice: `lookup-patient`
reads them all back with their `appointmentId`s, the caller says which, and the agent sends that
id. Test it once with two bookings on one line.
