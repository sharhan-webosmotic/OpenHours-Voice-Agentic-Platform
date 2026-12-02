import { pathToFileURL } from 'node:url';
import { disconnectDatabase } from '../src/db/tenant-client.js';
import { backfillCallOutputs } from '../src/voice/ingest.service.js';

/**
 * `pnpm --filter @clinicai/api db:backfill-call-outputs`
 *
 * Fills the summary and the caller's name on calls ingested before the platform read the
 * agent's output variables (2026-11-30), from the call-finished payloads it already stores.
 * Safe to run more than once: it only fills fields that are still empty. It prints counts and
 * never a payload, because a payload is patient data.
 *
 * It writes to whatever DATABASE_URL names. Run it against your own local database; a shared
 * or production one is the release process's, not a session's.
 */
const out = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await backfillCallOutputs();
    out(
      `read ${String(result.events)} stored call events, filled ${String(result.filled)} fields` +
        (result.unreadable > 0 ? `, ${String(result.unreadable)} payloads no longer parse` : ''),
    );
  } finally {
    await disconnectDatabase();
  }
}
