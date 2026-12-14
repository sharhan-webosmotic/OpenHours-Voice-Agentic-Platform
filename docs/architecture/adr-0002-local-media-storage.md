# ADR-0002: Company-hosted S3 media with temporary B2 read fallback

## Context

The deployed API uses B2; documentation still describes R2. The requested transition writes new
files on the company server first, and migrates old B2 objects in a later phase. The database
holds object keys. Existing access control and audits issue short-lived signed URLs, and D-007
forbids streaming files through request-wide transactions.

## Decision

Deploy the existing SeaweedFS technology on persistent server storage, exposed through a
credential-protected S3 HTTPS endpoint. This extends D-018's configuration-based provider choice.
Use the existing storage interface for all writes. Add an optional, explicitly configured
read fallback for the media bucket only: a primary HEAD returning 404 selects the same key in
B2; all other failures propagate. Disable fallback after verified migration. Preserve keys and
the existing service-layer permission/audit controls. No schema or browser changes.

## Alternatives

Writing directly to a filesystem would require a new private-download/signature mechanism and
conflict with the response-streaming constraint unless a separate serving layer were added.
Switching endpoints without fallback would break existing patient files until migration.
Migrating everything before cutover is simpler operationally, but does not follow the requested
two-stage rollout. A separate metadata location column would add a schema migration unnecessarily
for immutable keys and a temporary transition.

## Consequences

Fallback adds a HEAD request per media link; only absence permits a legacy read, not outages.
The same-domain /files route removes its transport prefix, preserving the signed Host and
raw storage URI. Internal S3_ENDPOINT is separate from browser-facing S3_PUBLIC_URL. Only media
GET/HEAD paths are exposed; bucket listings, backups and writes stay internal. Temporary links
are bearer credentials, not session-bound reads; unsigned, expired and tampered links are denied.
Responses are private/no-store and links must stay out of proxy logs. Both stores remain credential-protected. No automatic write fallback or dual writes.
Deletion must cover both stores if physical media deletion is added during transition.
Local disk and network failures now affect files, and single-node storage needs monitoring,
off-server backups and a tested restore. Backup jobs currently share primary storage settings,
so operators must arrange independent backups as part of cutover. Rollback after local writes
must preserve those writes. Activation and acceptance checks are in operations/local-storage.md.
