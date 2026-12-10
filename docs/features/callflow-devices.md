# CallFlow phones and AI hours (D-034)

The contract between this API and the CallFlow Android app, which lives in its own repository,
and the clinic dashboard's view of the same phones. `apps/api/src/modules/devices/devices.schemas.ts`
is the source of truth for every shape below, and this file must agree with it.

## What it does

- The clinic owner signs in on a phone with their dashboard email and password. After that,
  anyone at the clinic can use the app on that phone. No other role can sign in yet.
- A signed-in phone reports its model and its SIMs, and reads and edits the clinic's **AI
  hours**: per SIM, the times that SIM's calls go to the AI receptionist.
- The clinic dashboard (Mobile App page, Clinic phones tab, owner only) lists every phone,
  with no limit, and edits the same
  AI hours. Each row records where it was created and last changed: on the phone (by its model)
  or from the dashboard (by the user's name).
- The routing mode (always AI, ring at reception, or follow my hours) is chosen in the app and
  never sent to the API.
- A phone that is signed out, or whose owner is deactivated, has their password reset, or whose
  clinic is suspended, is refused on its next request. The app must then ring for every call.

## Conventions

- Base URL: `https://<api host>/api/v1`. All bodies are JSON. Errors are `application/problem+json`
  with `type`, `title`, `status` and a `detail` written to be shown to a person.
- Times of day are **clinic-local** minutes after midnight (0 to 1439), in the clinic's `timezone`
  (an IANA zone), not the phone's. Instants (`createdAt`, `serverTime`) are UTC ISO-8601.
- Days are a bitmask, **Monday first**: Monday 1, Tuesday 2, Wednesday 4, Thursday 8, Friday 16,
  Saturday 32, Sunday 64. Every day is 127. A day bit names the day the window starts on.
- A window whose end is before its start runs past midnight: 20:00 to 09:00 is one window. An end
  of 0 means "until midnight". A start equal to the end is refused.
- Phone numbers are E.164 (`+919800000001`).

## Phone authentication

`POST /devices/sign-in` returns a `deviceToken`. Every other phone request sends it as:

```
X-Device-Token: <deviceToken>
```

The token is shown once, is stored only as a hash on the server, and has no expiry. It stops
working when the phone signs out, is signed out from the dashboard, or signs in again (which
issues a new one). A refused token always gets the same answer, so the app cannot tell why:

```
401  type .../problems/unauthorized   detail "Device authentication failed."
```

On any 401 the app deletes the token, shows the sign-in screen and rings for every call.
A dashboard access token is not accepted on phone routes, and a device token is not accepted on
dashboard routes.

## Sign in

`POST /devices/sign-in`, with no token. It shares the dashboard sign-in's rate limits and lockout.

```json
{
  "email": "owner@clinic.example",
  "password": "********",
  "installId": "3f2a9c1e-8b7d-4e21-a0c4-5d6e7f809a1b",
  "label": "Reception phone",
  "device": {
    "manufacturer": "Xiaomi",
    "model": "Redmi Note 12",
    "androidVersion": "14",
    "appVersion": "1.0.0"
  },
  "sims": [
    {
      "slot": 1,
      "simName": "Clinic line",
      "carrierName": "Jio",
      "phoneNumber": "+919800000001",
      "forwardingStatus": "VERIFIED"
    },
    { "slot": 2, "carrierName": "Vi", "forwardingStatus": "NOT_SET" }
  ]
}
```

- `installId`: 8 to 128 letters, digits, `-` or `_`. Use Android's `Settings.Secure.ANDROID_ID`,
  which survives a reinstall of the app. Signing in again with the same id reuses the same phone
  record, so its AI hours are kept. A new id is a new phone.
- `label`: optional, up to 60 characters. A new phone defaults to its model, and a returning
  phone keeps its label unless one is sent.
- `sims`: the phone's **complete** list, at most 4, each slot once. A slot left out is a SIM that
  has been removed. `simName`, `carrierName` and `phoneNumber` are optional (send null or leave
  them out when unknown). `forwardingStatus` is `NOT_SET`, `SET_NOT_TESTED` or `VERIFIED`.

`201`:

```json
{
  "deviceId": "0193f000-0000-7000-8000-000000000001",
  "deviceToken": "<opaque string, store it in encrypted storage>",
  "clinic": { "id": "…", "name": "…", "timezone": "Asia/Kolkata" },
  "serverTime": "2026-12-10T05:30:00.000Z"
}
```

| Status | When                                                                                          |
| ------ | --------------------------------------------------------------------------------------------- |
| 400    | The body is invalid. `errors[]` names each field                                              |
| 401    | Wrong email or password, inactive account, locked out, or clinic not active                   |
| 403    | `forbidden`: "Only the clinic owner can sign in on this app."                                 |
| 403    | `password-change-required`: "Sign in on the clinic dashboard and change your password first." |
| 429    | Too many attempts. Wait and try again                                                         |

## Report state

`PUT /devices/me`. Send it when the app opens, when a SIM is inserted or removed, and when
forwarding is set up or tested. The body is `device` and `sims` exactly as in sign-in. `200`
returns `{ deviceId, clinic, serverTime }`.

## Sign out

`POST /devices/me/sign-out`. `204`. The token stops working at once. The phone's AI hours are
kept for the next sign-in on the same `installId`.

## AI hours from the phone

All of these need `X-Device-Token`.

### Read

`GET /devices/me/ai-hours`. `200`:

```json
{
  "timezone": "Asia/Kolkata",
  "serverTime": "2026-12-10T05:30:00.000Z",
  "items": [
    {
      "id": "0193f000-0000-7000-8000-000000000021",
      "deviceId": "0193f000-0000-7000-8000-000000000001",
      "simId": "0193f000-0000-7000-8000-000000000011",
      "simSlot": 1,
      "name": "Lunch break",
      "daysMask": 31,
      "startMinute": 780,
      "endMinute": 840,
      "enabled": true,
      "version": 3,
      "createdFrom": { "source": "DEVICE", "userName": null },
      "updatedFrom": { "source": "DASHBOARD", "userName": "Asha Rao" },
      "createdAt": "2026-12-01T05:00:00.000Z",
      "updatedAt": "2026-12-02T05:00:00.000Z"
    }
  ]
}
```

This is the full set for this phone, every SIM, removed SIMs included. Replace the local copy
with it. Read it when the app opens and after every write, since the dashboard may have changed
something.

### Create

`POST /devices/me/ai-hours`

```json
{
  "id": "0193f000-0000-7000-8000-000000000099",
  "simSlot": 1,
  "name": "Evening",
  "daysMask": 127,
  "startMinute": 1200,
  "endMinute": 540,
  "enabled": true
}
```

The **app chooses the `id`** (a UUID) so a create can be retried safely: sending the same `id`
again returns the row that exists, with `200` instead of `201`. `name` is optional (up to 60
characters). `enabled` defaults to true.

### Edit

`PATCH /devices/me/ai-hours/{id}`. Send `version` (from the row as last read) and only the
fields that change, `simSlot` included to move the row to another SIM. `200` returns the row,
with `version` one higher.

### Delete

`DELETE /devices/me/ai-hours/{id}?version=3`. `204`.

### Errors on AI hours writes

| Status | `type` ends with    | When                                                                     |
| ------ | ------------------- | ------------------------------------------------------------------------ |
| 400    | `validation-failed` | A field is out of range, or the start equals the end                     |
| 404    | `not-found`         | The row or the SIM slot is not on this phone                             |
| 409    | `ai-hours-overlap`  | Enabled windows on one SIM may not overlap, past midnight included       |
| 409    | `stale-version`     | The row changed since it was read. Read again, then retry on the new row |
| 409    | `conflict`          | The SIM was removed from the phone, or the `id` belongs to another row   |

Windows that only touch (one ends at 14:00, the next starts at 14:00) do not overlap. A disabled
window is never checked for overlap, and enabling it is.

## The dashboard

Owner only (`devices` read and write in `packages/shared/permissions.ts`). The dashboard's own
session, not a device token.

On screen this is the Clinic phones tab of the Mobile App page (`/mobile-app?tab=phones`),
beside the Install the app tab. Anyone who may read the clinic settings sees the install
content, and only the owner sees the tabs and the phones. Phones are listed in a column beside
the chosen phone, signed in first, five to a page, each with a pill per SIM saying whether its
forwarding works, and a search box once there are more than five. Each SIM is its own card:
its forwarding state, then its AI hours in week order (by first day, then start time), four to
a page, each with its days, its times, its on or off state and where it was last set.

| Method and path                                            | Does                                                           |
| ---------------------------------------------------------- | -------------------------------------------------------------- |
| `GET /devices?limit=&cursor=`                              | Every phone, newest first, with its SIMs and an AI hours count |
| `GET /devices/{deviceId}`                                  | One phone, its SIMs, the clinic's `timezone`, and its AI hours |
| `POST /devices/{deviceId}/sign-out`                        | Signs the phone out (`204`)                                    |
| `POST /devices/{deviceId}/ai-hours`                        | Adds hours. Body as the phone's, with `simId` and no `id`      |
| `PATCH /devices/{deviceId}/ai-hours/{aiHoursId}`           | Edits, with `version`. `simId` moves the row                   |
| `DELETE /devices/{deviceId}/ai-hours/{aiHoursId}?version=` | Deletes (`204`)                                                |

`signedIn` on a phone is true only while its token works and its owner may still hold it. A phone
of another clinic answers `404`, never `403`.

## Audit

Every sign-in, sign-out and AI hours change writes an audit row naming the phone or the user, the
source (`DEVICE` or `DASHBOARD`) and which fields changed. It never holds a password, a token or
a phone number.

## What is not here

- Manager and staff sign-in on the phone (later, when needed).
- The routing mode, call events and caller numbers. The phone does not send calls to the API.
- The pairing-code flow, which this replaced. Its tables are still in the schema, see
  `docs/BACKLOG.md` CF1.
