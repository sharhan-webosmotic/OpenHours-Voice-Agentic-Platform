import { pathToFileURL } from 'node:url';
import { disconnectDatabase } from '../src/db/tenant-client.js';
import { catchUpPendingFollowUpTiers } from '../src/modules/appointments/appointments.service.js';

/**
 * `pnpm --filter @clinicai/api db:retier-pending-follow-ups`
 *
 * Applies the follow-up tier rule (D-035, amended 2026-12-11) to the agent bookings still
 * awaiting reception whose earlier visit was marked done before the rule existed. Safe to run
 * more than once. It prints counts and never a name.
 *
 * It writes to whatever DATABASE_URL names. Run it against your own local database; a shared
 * or production one is the release process's, not a session's.
 */
const out = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await catchUpPendingFollowUpTiers();
    out(
      `checked ${String(result.patients)} patients with pending phone follow-ups, moved ${String(result.moved)} bookings to their tier`,
    );
  } finally {
    await disconnectDatabase();
  }
}
