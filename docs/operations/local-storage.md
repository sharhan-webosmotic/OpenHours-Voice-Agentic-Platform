# Server-hosted media storage

Deployment completed on 11 December 2026: 78 live B2 media objects (147,245,309 bytes)
were copied with unchanged keys and passed byte verification. New uploads use the local
disk, and signed downloads use `https://clinicai.webosmotic.com/files/`. B2 originals and
legacy fallback remain in place. Off-server media backups, monitoring of this mount, and
a planned reboot test remain operational follow-ups. Do not rerun disk provisioning.

New recordings, prescription files, patient reports and stored report PDFs go to the company
server. Existing files remain readable from B2 while the migration copies and verifies them.
No schema change: retain every database object key exactly. This runbook prepares deployment;
it does not assume the checked-out code matches the running server's service manager or paths.

## Behaviour and boundaries

The existing API permissions and audit checks run before a signed link is issued. The private
SeaweedFS S3 gateway serves that link; the API never streams media (D-007). This deployment uses
`https://clinicai.webosmotic.com/files/` on the EXISTING domain. No additional DNS name is needed.
Set S3_ENDPOINT to the internal gateway and S3_PUBLIC_URL to the browser-facing URL. The latter
only affects media download links: uploads, HEAD checks, listings and deletes stay internal.
Without S3_PUBLIC_URL, existing deployments continue signing their S3_ENDPOINT directly.

The API signs the public Host and storage object path BEFORE adding `/files`. The reverse proxy
removes exactly `/files` from the raw request URI, keeps its encoding and query unchanged, and
passes the public Host. The resulting URI is exactly what was signed. Do not set S3_ENDPOINT
to a URL ending in `/files`: internal SDK operations would sign a path the gateway cannot serve.

The route is reachable from the internet but the files are not anonymously accessible. A valid
signature is required; the API only issues it after the existing user permission/tenant checks.
A signed link is a bearer credential: a person holding it can read the object until expiry,
without another login. This is NOT session-bound authorization on every media request. Use the
short expiry (300 seconds by default), never log links, and do not cache the responses. Session
revocation does not revoke an already-issued link before it expires.

With all LEGACY_* settings enabled, presignGet checks primary storage for the requested media
key. A successful HEAD signs the primary object. Only an explicit HTTP 404 signs the SAME key
in the legacy B2 media bucket. 403, timeouts and 5xx fail rather than hiding a local fault.
Legacy existence is determined when the browser fetches the signed B2 link. Writes, listings,
deletes and backup reads always use primary storage. There is no copying on read, no patient
data caching, and no anonymous bucket access. Requests are sequential and add one local HEAD
while fallback is enabled. SDK retries remain in effect.

Existing media keys are immutable IDs. Do not reuse a deleted primary key while fallback is
enabled: a missing primary key could expose its older B2 copy. Current media deletion is soft
deletion in the API; future physical deletion must address BOTH stores during this transition.

## Prepare the server

### Prepared rollout for the clinic server (December 2026)

The WD disk has already been provisioned. **Do not run the disk preparation again.**
Its filesystem UUID is `ca2d8956-075f-4caa-8507-37b6ebb4eab9`.
The live API uses systemd, `/opt/clinicai`, and `/etc/clinicai/api.env`. Nginx now terminates
HTTPS directly, using `/etc/nginx/snippets/clinicai-app.conf` for application routes.
The canonical live dashboard hostname is now
`clinicai.webosmotic.com`; the older `clinic.webosmotic.com` redirects dashboard pages there.
Use the canonical hostname for new file links. Neither hostname's signed file URLs may be
redirected to the other, because the signature includes Host.

This host already has a native `seaweedfs.service` using loopback port 8333 and
`/data/seaweedfs`. Leave it untouched. The host-specific rollout uses loopback **8334**
for the new Docker service on `/srv/clinicai/storage`, including the API endpoint,
Nginx upstream, migration destination and synthetic checks. Generic examples below
use 8333; the host-specific script deliberately overrides that port.

The prepared release lives at `/home/deploy/clinicai-deploy/storage-release`. It contains
an isolated build made from the **server's** revision `0a5249e`, with only the five storage
source files patched. This preserves the server's newer backend features and its uncommitted
frontend changes. No frontend rebuild or database migration is included.

From the user's own SSH terminal:

```sh
sudo python3 ~/clinicai-deploy/storage-release/complete_server_storage.py \
  --domain clinicai.webosmotic.com --phase all
```

The command installs Ubuntu's Docker/Compose packages if absent; creates root-only storage
credentials, B2 migration configuration and configuration backups; starts the private gateway;
checks B2 object totals against free space; adds the restricted `/files/` Nginx include; and
tests a synthetic signed download through the actual public HTTPS route. Only after that
passes does it restart the API with the new build and primary storage settings. The watchdog
timer is paused around that restart and restored. Existing Google Drive database backups
are independent of the API's S3 settings and are not modified by this rollout.

It then runs `rclone copy --immutable --metadata` and `rclone check --one-way --download`
for the entire live B2 **media bucket**, preserving bucket name, keys, bytes and content types.
It does not sync, delete source files, copy historical object versions or migrate database
backup buckets. New destination-only objects are allowed; conflicting destination files cause
failure instead of being overwritten. Verification downloads both copies, so B2 transfer/API
charges may apply. Counts and byte totals are printed; file names, signed URLs and credentials
are suppressed. Run in a persistent SSH terminal/session if the data copy is long.

Phases can also be run separately with `--phase prepare`, `--phase activate`, and `--phase migrate`.
If the copy fails or SSH disconnects, inspect the running command before retrying `--phase migrate`;
the host lock prevents concurrent rollouts. Do not regenerate credentials or clear the disk.
The root-only state is `/etc/clinicai/local-storage/state.json`; configuration/build backups
are under `/var/backups/clinicai-storage/cutover-<timestamp>/`.

After API activation, a failure retains local primary storage and B2 fallback, preserving
access to new writes. Repair the error and continue rather than blindly restoring B2-only
settings. Successful byte verification is recorded in the state file. B2 fallback remains
enabled until application-level acceptance checks pass. New local media still needs an
independent off-server backup; the existing Google Drive **database** job does not copy media.

From the deployed repository root, with Docker Compose installed:

For this server's approved WD disk, first follow
[the disk setup instructions](../../infra/storage/prepare-disk.md). Do not run a format or
create a fresh directory over existing storage. The storage service now requires the
LOCAL_STORAGE_EXPECTED_VOLUME_UUID printed after provisioning, and refuses to start if the
mounted disk marker is absent or mismatched.

```sh
sudo install -d -m 700 /srv/clinicai/storage
cp infra/storage/.env.example infra/storage/.env
chmod 600 infra/storage/.env
```

Edit that file on the server. Generate two independent keys with `openssl rand -hex 32` and
place them in LOCAL_STORAGE_ACCESS_KEY_ID and LOCAL_STORAGE_SECRET_ACCESS_KEY. Use a persistent
disk mount for LOCAL_STORAGE_DATA_DIR; confirm it is mounted before starting containers. The
data directory contains metadata as well as file data: preserve the ENTIRE directory.

The listener binds only to loopback by default. If the reverse proxy is on a different server,
set LOCAL_STORAGE_BIND_IP to this server's LAN IP, and restrict port 8333 to that proxy's IP
using the host firewall. Do not publish master, volume, filer or administrative ports.

```sh
docker compose --env-file infra/storage/.env -f infra/storage/compose.yml up -d
docker compose --env-file infra/storage/.env -f infra/storage/compose.yml ps -a
```

Require storage healthy and init exited 0. The bundled image is pinned to the repo's existing
SeaweedFS version; it is a single-node deployment, with no high availability. Size its disk,
monitor free space, restrict host access and arrange encrypted disks and off-server backups.
Never run `down -v` or delete the persistent directory as a troubleshooting step.

## Configure HTTPS and the API

Add a `/files/` route to the existing clinicai.webosmotic.com HTTPS virtual host. Adapt
`infra/storage/nginx.conf.example` to the actual proxy: its map goes in the http context and
its locations go inside the existing server block. Keep the current dashboard, /api and /admin
routes. The example only permits media object paths in clinicai-recordings and GET/HEAD;
listings, backups, writes and administrative paths are refused. Change the bucket allow-list
if the media bucket is named differently. It does not serve a public filesystem directory.

The proxy strips only `/files`, preserving raw object-path encoding, query strings, Host and
range requests. It marks responses private/no-store. Disable access logging and caching at
EVERY preceding proxy/CDN too. Ensure
browser-facing error logs and observability tools do not retain signed query strings either.
The storage S3 endpoint remains private in the sense that every object requires credentials
or a valid temporary signature; its HTTPS route must be reachable by authorized users.

Before changing the running API environment, save its current configuration securely.
Copy its existing B2 endpoint, region, key pair and media bucket into these five fields:

```dotenv
LEGACY_S3_ENDPOINT=https://s3.REGION.backblazeb2.com
LEGACY_S3_REGION=REGION
LEGACY_S3_ACCESS_KEY_ID=OLD_B2_KEY_ID
LEGACY_S3_SECRET_ACCESS_KEY=OLD_B2_SECRET
LEGACY_RECORDINGS_BUCKET=OLD_B2_MEDIA_BUCKET
```

Use actual server settings, not these placeholders. Prefer a read-only B2 application key
restricted to this bucket. All five fields must be present together, otherwise startup fails.
Keep existing permission to list as well as read objects: primary HEAD must return 404 for a
missing object, not an ambiguous 403. Do not broaden public/anonymous access.

Update the primary storage settings in the API's actual service environment:

```dotenv
S3_ENDPOINT=http://127.0.0.1:8333
S3_PUBLIC_URL=https://clinicai.webosmotic.com/files
AWS_REGION=us-east-1
S3_FORCE_PATH_STYLE=true
AWS_ACCESS_KEY_ID=LOCAL_STORAGE_ACCESS_KEY_ID_VALUE
AWS_SECRET_ACCESS_KEY=LOCAL_STORAGE_SECRET_ACCESS_KEY_VALUE
RECORDINGS_BUCKET=clinicai-recordings
BACKUPS_BUCKET=clinicai-backups
```

If the API is containerized, localhost refers to that API container: use the storage service's
reachable internal address instead. If the API is on another machine, restrict the gateway's
LAN listener to authorized internal clients. S3_PUBLIC_URL must use HTTPS in production.
Bucket names must match infra/storage/.env. Keep PRESIGNED_URL_TTL_SECONDS at its existing
short lifetime. Deploy the new API build and restart it through its existing service manager;
do not overwrite DATABASE_URL, JWT secrets, CORS settings or other unrelated configuration.
No browser build or database migration is required for this change.

IMPORTANT: the backup command also uses the primary S3 configuration. New database dumps will
therefore go to local storage too; historical B2 backups do not use the media fallback. Review
the deployed backup scheduler before switching, and arrange an independent off-server backup
of the database AND the full storage data/metadata. A second folder on this server is not an
off-server backup. Existing B2 copies are not backups of new local uploads.

## Acceptance checks before using real files

- Upload a synthetic patient report and prescription image; open both from a browser outside
  the company network. Verify they exist in local storage and were not newly uploaded to B2.
- Process a test call and play its new recording, including seeking/range requests.
- Open an OLD B2 report, prescription and recording; URLs should use B2 when no local copy exists.
- Fetch a local object without a signature: it must be refused. Verify expired/tampered links
  are refused, /files/ cannot list objects, backups cannot be fetched there, and public uploads
  are blocked. Confirm responses are private/no-store and audio seeking still works.
- Verify API permissions/cross-clinic access still behave as before. Someone holding a valid
  signed link can use it until expiry; if stricter session-bound reads are required, do not
  deploy this arrangement without changing that authorization design.
- Restart storage and the API and re-open the files to confirm persistence.
- Test local storage unavailability: uploads fail visibly; there is no fallback write to B2.
- Check disk alerts and perform an off-server backup/restore exercise.

Record results before considering deployment complete. Never use actual patient files in logs.

## Migration acceptance and rollback

Copy live B2 media objects to primary storage preserving keys, bytes and content types. Use a
non-destructive copy and verify content integrity (not multipart ETags alone), counts and sizes.
Do not overwrite a newer local object with an older B2 version. Decide separately whether
historical versions/deleted objects and database backups should be migrated. Once every
database-referenced media key is verified locally, clear ALL five LEGACY_* settings and restart
the API. HEAD checks then stop. Keep B2 until validation and the agreed retention period finish.

After new local writes, rolling back only the environment to B2 loses access to those files.
Pause writers/jobs and copy/verify local-only objects back first, or keep local as primary and
repair it. Do not delete either store during rollback. No migration or production restart is
performed merely by editing this repository. The host-specific rollout above performs them
only when the human runs its command in the server terminal.
