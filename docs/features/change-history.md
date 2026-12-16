# The change history

Every insert, update and delete on the application's tables is kept in `history.data_changes`,
with the values before and after and who made the change (D-041). This page is for whoever has
to answer "who changed this, when, and what was it before?".

The clinic owner reads their own clinic's records added and edited on the dashboard's
**Activity log** page (D-042). Everything else, deletions included and across clinics, is read
from the database as the owner. The API's own login (`app_user`) cannot read the table: it
reaches the history only through `history.clinic_changes`, for the clinic it is scoped to.

## Opening the database

On the server, from the directory with the compose file:

```bash
docker compose exec <postgres-service> psql -U <owner-user> -d <database>
```

Use the owner login, not `app_user`. Times are stored in UTC, so every query below converts them
to India time.

## What one row holds

| Column                        | Meaning                                                                                                               |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `changed_at`                  | When the change was made                                                                                              |
| `table_name`, `row_id`        | Which record: for example `patients` and the patient's id                                                             |
| `operation`                   | `INSERT`, `UPDATE` or `DELETE`                                                                                        |
| `changed_fields`              | For an update, the columns that changed                                                                               |
| `old_values`, `new_values`    | For an update, only the changed columns before and after. For an insert, the new row. For a delete, the row as it was |
| `actor_kind`                  | `USER`, `DEVICE` (the clinic's phone), `VOICE_AGENT` or `SYSTEM` (a job, a script, or a direct database edit)         |
| `actor_user_id`, `actor_role` | The signed-in user and their role                                                                                     |
| `actor_device_id`             | The phone, when the change came from the phone app                                                                    |
| `ip_address`, `user_agent`    | Where the request came from, and the browser or app                                                                   |
| `request_id`                  | The request, the same id as on its `audit_logs` rows                                                                  |
| `transaction_id`              | Changes made together share it                                                                                        |
| `database_user`               | The database login. `app_user` is the API. Anything else is a script or a direct edit                                 |

A column ending in `_hash` (passwords, tokens, secrets) shows `<hidden>`: you can see that it
changed, never the value.

## Queries

The latest 50 changes, with who made them:

```sql
SELECT c.changed_at AT TIME ZONE 'Asia/Kolkata' AS time_ist,
       c.table_name, c.row_id, c.operation, c.changed_fields,
       c.old_values, c.new_values,
       c.actor_kind, u.full_name, u.email, c.actor_role,
       c.ip_address, c.user_agent, c.database_user
FROM history.data_changes c
LEFT JOIN public.users u ON u.id = c.actor_user_id
ORDER BY c.id DESC
LIMIT 50;
```

Everything that ever happened to one record, oldest first (the id is in the dashboard's address
bar):

```sql
SELECT c.changed_at AT TIME ZONE 'Asia/Kolkata' AS time_ist,
       c.operation, c.changed_fields, c.old_values, c.new_values,
       u.full_name, c.actor_kind, c.ip_address
FROM history.data_changes c
LEFT JOIN public.users u ON u.id = c.actor_user_id
WHERE c.table_name = 'patients' AND c.row_id = '<patient id>'
ORDER BY c.id;
```

Everything one person changed on one day:

```sql
SELECT c.changed_at AT TIME ZONE 'Asia/Kolkata' AS time_ist,
       c.table_name, c.row_id, c.operation, c.changed_fields, c.ip_address
FROM history.data_changes c
JOIN public.users u ON u.id = c.actor_user_id
WHERE u.email = '<email>'
  AND c.changed_at >= '2026-12-16 00:00+05:30'
  AND c.changed_at <  '2026-12-17 00:00+05:30'
ORDER BY c.id;
```

Changes made outside the API (by a script or directly in the database):

```sql
SELECT changed_at AT TIME ZONE 'Asia/Kolkata' AS time_ist,
       table_name, row_id, operation, changed_fields, database_user
FROM history.data_changes
WHERE database_user <> 'app_user'
ORDER BY id DESC
LIMIT 50;
```

## The IP address

The IP is only the user's own if the API is told it sits behind nginx: `TRUST_PROXY` must be set
in the server's environment. If every row shows the same address (nginx's own, or a Docker
network address), it is not set.

## What is not recorded

- `audit_logs`, which is its own append-only record, and `refresh_tokens`, which change on
  every token refresh. Sign-ins and sign-outs are in `audit_logs`.
- `webhook_events` and `call_transcript_turns`: what Sarvam sent, stored once as it arrived.
- An update that changes only `updated_at` or `last_seen_at` (a phone checking in).

## Adding a table

Nothing to do. `pnpm db:sql` adds the trigger to any table that is missing it, on every run,
and `tests/data-change-history.test.ts` fails if a table is without one.
