import type { Prisma } from '../../generated/prisma/client.js';
import type { TenantDb } from '../../db/tenant-client.js';

/**
 * The weekly report's reads and its one write (D-048). The only Prisma in the module.
 *
 * Every figure in the report (calls, AI bookings, AI revenue) is read by the analytics
 * repository, the overview's own, so the email and the screen agree by construction. What is here
 * is the setting kept in the clinic's settings document.
 */

export type WeeklyReportSettings = {
  readonly enabled: boolean;
  readonly recipients: readonly string[];
  /** The first day (a Monday) of the last week sent, so a week is never sent twice. */
  readonly lastSentWeek: string | null;
};

const DEFAULTS: WeeklyReportSettings = { enabled: false, recipients: [], lastSentWeek: null };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads the setting from the organisation's settings document, tolerating its absence. */
const settingsFrom = (settings: Prisma.JsonValue): WeeklyReportSettings => {
  const stored = isRecord(settings) ? settings.weeklyReport : undefined;
  if (!isRecord(stored)) {
    return DEFAULTS;
  }
  return {
    enabled: stored.enabled === true,
    recipients: Array.isArray(stored.recipients)
      ? stored.recipients.filter((entry): entry is string => typeof entry === 'string')
      : [],
    lastSentWeek: typeof stored.lastSentWeek === 'string' ? stored.lastSentWeek : null,
  };
};

export type ReportClinic = {
  readonly name: string;
  readonly timeZone: string;
  readonly settings: WeeklyReportSettings;
};

export const clinicForReport = async (
  db: TenantDb,
  organisationId: string,
): Promise<ReportClinic | null> => {
  const row = await db.organisation.findUnique({
    where: { id: organisationId },
    select: { name: true, timezone: true, settings: true },
  });
  return row === null
    ? null
    : { name: row.name, timeZone: row.timezone, settings: settingsFrom(row.settings) };
};

/**
 * Writes the setting INSIDE the settings document, keeping every other key in it: the document
 * holds other clinic toggles, and replacing it whole would switch them off.
 */
export const saveSettings = async (
  db: TenantDb,
  organisationId: string,
  next: WeeklyReportSettings,
): Promise<void> => {
  const row = await db.organisation.findUnique({
    where: { id: organisationId },
    select: { settings: true },
  });
  const current = isRecord(row?.settings) ? row.settings : {};
  await db.organisation.update({
    where: { id: organisationId },
    data: {
      settings: {
        ...(current as Prisma.InputJsonObject),
        weeklyReport: {
          enabled: next.enabled,
          recipients: [...next.recipients],
          lastSentWeek: next.lastSentWeek,
        },
      },
    },
  });
};

/** Every clinic with the report switched on, for the scheduled run. Ids only. */
export const clinicsWithReportOn = async (db: TenantDb): Promise<readonly string[]> => {
  const rows = await db.organisation.findMany({
    where: { status: 'ACTIVE', settings: { path: ['weeklyReport', 'enabled'], equals: true } },
    select: { id: true },
  });
  return rows.map((row) => row.id);
};
