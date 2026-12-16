# CallFlow phones, AI hours and call routing (D-034, D-042, D-043)

The contract between this API and the CallFlow Android app, which lives in its own repository,
and the clinic dashboard's view of the same phones. `apps/api/src/modules/devices/devices.schemas.ts`
is the source of truth for every shape below, and this file must agree with it.

## What it does

- The clinic owner signs in on a phone with their dashboard email and password. After that,
  anyone at the clinic can use the app on that phone. No other role can sign in yet.
- A signed-in phone reports its model and its SIMs, and reads its **AI hours**: the times calls
  go to the AI receptionist. Each window is for all phones (the default, which a phone signed in
  later also follows) or for phones the owner chose, and every SIM of a phone follows the windows
  that reach it. **The phone cannot change them** (D-042).
- The clinic dashboard (Mobile App page, owner only) sets the AI hours on its AI hours tab, and
  lists every phone, with no limit, on its Clinic phones tab.
- How each phone routes calls (ring at reception, follow the AI hours, or always AI) is set per
  phone by the owner on the dashboard, and the phone reads it and follows it (D-043).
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
returns `{ deviceId, clinic, serverTime, callRouting }`.

## Call routing

`callRouting` says how this phone routes calls (D-043). The owner sets it on the dashboard, and
the phone follows it and offers no way to change it:

| Value       | The phone                                                               |
| ----------- | ----------------------------------------------------------------------- |
| `RECEPTION` | Rings at reception for every call                                       |
| `AI_HOURS`  | Sends calls to the AI in its AI hours, and rings at reception otherwise |
| `ALWAYS_AI` | Sends every call to the AI receptionist                                 |

A new phone starts at `AI_HOURS`. It comes back on `PUT /devices/me` and on
`GET /devices/me/ai-hours`, so the app picks up a change the next time it makes either call. A
phone that gets `401` rings for every call, whatever its routing.

## Sign out

`POST /devices/me/sign-out`. `204`. The token stops working at once. The phone's AI hours are
kept for the next sign-in on the same `installId`.

## AI hours on the phone

The phone **reads** AI hours and never writes them (D-042). They are set on the clinic dashboard.

### Read

`GET /devices/me/ai-hours`, with `X-Device-Token`. `200`:

```json
{
  "timezone": "Asia/Kolkata",
  "serverTime": "2026-12-16T05:30:00.000Z",
  "callRouting": "AI_HOURS",
  "items": [
    {
      "id": "6f1c2a9e-3b4d-5e6f-8a7b-9c0d1e2f3a4b",
      "deviceId": "0193f000-0000-7000-8000-000000000001",
      "simId": "0193f000-0000-7000-8000-000000000011",
      "simSlot": 1,
      "name": "Evening",
      "daysMask": 127,
      "startMinute": 1200,
      "endMinute": 540,
      "enabled": true,
      "version": 2,
      "createdFrom": { "source": "DASHBOARD", "userName": "Asha Rao" },
      "updatedFrom": { "source": "DASHBOARD", "userName": "Asha Rao" },
      "createdAt": "2026-12-16T05:00:00.000Z",
      "updatedAt": "2026-12-16T05:10:00.000Z"
    }
  ]
}
```

The shape has not changed, apart from the added `callRouting`. The items are the windows that reach this phone: those for all phones
and those the owner chose this phone for. Each appears **once for every SIM still in this phone**, so a phone with two SIMs gets every window twice, once with `simSlot` 1 and once
with 2. A SIM the phone no longer reports gets none, and neither does a SIM the owner removed
that window from on the dashboard. `id` is stable: the same window on the same
SIM has the same id on every read, and it differs between SIMs. `source` is always `DASHBOARD`.

This is the full set for this phone. Replace the local copy with it. Read it when the app opens
and regularly after that, since the dashboard may change the hours at any time.

### Writes are refused

`POST /devices/me/ai-hours`, `PATCH /devices/me/ai-hours/{id}` and
`DELETE /devices/me/ai-hours/{id}` still exist so an older app gets a clear answer:

```
403  type .../problems/forbidden   detail "AI hours are set on the clinic dashboard."
```

The token is checked first, so a phone that is signed out still gets the `401` it acts on. The app
should not offer adding, editing or deleting AI hours, and should send the person to the clinic
dashboard instead.

## The dashboard

Owner only (`devices` read and write in `packages/shared/permissions.ts`). The dashboard's own
session, not a device token.

On screen this is the Mobile App page, with three tabs: Install the app, Clinic phones
(`?tab=phones`) and AI hours (`?tab=hours`). Anyone who may read the clinic settings sees the
install content, and only the owner sees the tabs, the phones and the hours.

- **AI hours** starts with "How each phone answers": every phone of the clinic, signed-out ones
  marked, each with Ring at reception, Follow AI hours and Always AI, saved as soon as one is
  chosen. Below it, it lists the clinic's windows in week order (by first day, then start time), six to
  a page, each with its days, its times, its on or off state, which phones it is for and who last
  set it, with add, edit and delete. Adding or editing chooses All phones (the default) or
  Chosen phones, from every phone of the clinic, signed-out ones marked.
- **Clinic phones** lists the phones in a column beside the chosen phone, signed in first, five
  to a page, each with a pill per SIM saying whether its forwarding works, and a search box once
  there are more than five. The chosen phone shows a button to the AI hours tab, a note when its
  call routing means it does not use its hours, then each SIM still in it as a card with its
  forwarding state and the AI hours that reach the phone. Each window there can be removed from
  that SIM alone, and a removed one stays listed, marked, with Add back.

| Method and path                                     | Does                                                                  |
| --------------------------------------------------- | --------------------------------------------------------------------- |
| `GET /devices?limit=&cursor=`                       | Every phone, newest first, with its SIMs                              |
| `GET /devices/{deviceId}`                           | One phone, its SIMs and the clinic's `timezone`                       |
| `POST /devices/{deviceId}/sign-out`                 | Signs the phone out (`204`)                                           |
| `PUT /devices/{deviceId}/call-routing`              | Sets `callRouting`, returns the phone                                 |
| `GET /ai-hours`                                     | The clinic's AI hours and its `timezone`                              |
| `POST /ai-hours`                                    | Adds hours: `name`, `daysMask`, `startMinute`, `endMinute`, `enabled` |
| `PATCH /ai-hours/{aiHoursId}`                       | Edits, with `version` and only the fields that change                 |
| `DELETE /ai-hours/{aiHoursId}?version=`             | Deletes (`204`)                                                       |
| `PUT /ai-hours/{aiHoursId}/removed-sims/{simId}`    | Stops the window on that SIM only, returns the window                 |
| `DELETE /ai-hours/{aiHoursId}/removed-sims/{simId}` | Puts the window back on that SIM, returns the window                  |

`allPhones` defaults to true. With `allPhones: false`, `phoneIds` names at least one phone of the
clinic, at most 100, each once. Each window comes back with `allPhones` and `phones` (`id` and
`label` of each phone chosen) and `removedSimIds`, the SIMs it was removed from.

Removing a window from a SIM, or putting it back, leaves its `version` as it was and answers
`404` for a window or SIM that is not the clinic's and `409 conflict` when the window does not
reach that SIM's phone. Doing either twice changes nothing the second time.

AI hours writes answer `400` for a field out of range, a start equal to the end, no phone chosen,
or phones named alongside `allPhones: true`, `404` for a window or a phone that is not the
clinic's, `409 ai-hours-overlap` for enabled windows that reach a common phone and would share
time (windows that only touch do not, a disabled window is never checked, and enabling it is),
and `409 stale-version` for an edit or delete made against an older `version`.

Each phone in the list and detail carries `callRouting` and `callRoutingUpdatedAt` (null until
the owner first changes it). `PUT /devices/{deviceId}/call-routing` answers `400` for a value
not in the table above.

`signedIn` on a phone is true only while its token works and its owner may still hold it. A phone
of another clinic answers `404`, never `403`.

## Audit

Every sign-in and sign-out writes an audit row naming the phone or the user, and every AI hours
change one naming the user and which fields changed. Removing a window from a SIM or putting it
back records the SIM and phone ids. A call routing change records the old and
new value. It never holds a password, a token or a
phone number.

## What is not here

- Manager and staff sign-in on the phone (later, when needed).
- Call events and caller numbers. The phone does not send calls to the API.
- The pairing-code flow, which this replaced. Its tables are still in the schema, see
  `docs/BACKLOG.md` CF1.
