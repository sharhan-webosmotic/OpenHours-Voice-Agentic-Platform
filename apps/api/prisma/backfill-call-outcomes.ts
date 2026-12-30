import { pathToFileURL } from 'node:url';
import { disconnectDatabase } from '../src/db/tenant-client.js';
import { backfillCallOutcomes } from '../src/voice/call-outcome.js';

/**
 * `pnpm --filter @clinicai/api db:backfill-call-outcomes`
 *
 * Links calls taken before 2026-12-30 to the appointment the agent booked, moved or cancelled
 * on them, so past weeks of the Call logs report count what really happened. Safe to run more
 * than once: only calls with no outcome are read, and one with no match stays as it is. It
 * prints counts and never a name or a number.
 *
 * It writes to whatever DATABASE_URL names. Run it against your own local database; a shared
 * or production one is the release process's, not a session's.
 */
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { checked, linked } = await backfillCallOutcomes();
    process.stdout.write(
      `checked ${String(checked)} calls with no outcome, linked ${String(linked)} to an appointment\n`,
    );
  } finally {
    await disconnectDatabase();
  }
}
