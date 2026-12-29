import { addDays, clinicDayOf, weekdayOf, zonedParts } from '@clinicai/shared';
import { NotFoundError, ServiceUnavailableError, ValidationError } from '../../common/errors.js';
import { logger } from '../../common/logger.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { withClinicScope } from '../../db/principal-scope.js';
import { asSystem, withTenant, type TenantDb } from '../../db/tenant-client.js';
import { LOGO_ATTACHMENT } from '../../email/logo.js';
import type { Mailer } from '../../email/mailer.js';
import * as analytics from '../analytics/analytics.repository.js';
import { record } from '../audit/audit.service.js';
import { renderHtml, renderText, subjectOf } from './weekly-report.email.js';
import {
  attentionCount,
  callsByDay,
  figuresOf,
  lastFullWeek,
  weekStarting,
  type ReportWeek,
  type WeekFacts,
  type WeeklyReport,
} from './weekly-report.figures.js';
import { renderReportPdf } from './weekly-report.pdf.js';
import * as repository from './weekly-report.repository.js';
import type { WeeklyReportSettingsInput } from './weekly-report.schemas.js';

/**
 * The weekly report (D-048): last Monday to Sunday, emailed every Monday from 9:00 AM clinic
 * time to the people the platform team set, with a test the team can send to themselves first.
 *
 * THREE STEPS, NEVER ONE TRANSACTION: the figures are read in the clinic's scope, the email is
 * sent outside any transaction (apps/api/CLAUDE.md: no external call inside one), and the send is
 * recorded after. A send that fails records nothing, so the next hourly run tries again.
 *
 * PLATFORM ONLY: the setting is `organisations` (platform roles), so a clinic cannot change who
 * receives it, as the team asked (2026-12-24). The audit rows name the week and how many people
 * it went to, never an address.
 */

/** The hour, clinic time, from which Monday's report goes out. */
const SEND_FROM_MINUTE = 9 * 60;

const facts = async (
  db: TenantDb,
  organisationId: string,
  week: ReportWeek,
): Promise<WeekFacts> => {
  const visits = { gte: week.from, lt: week.to };
  const [calls, bookings, aiBilledMinor, totalBilledMinor] = await Promise.all([
    analytics.callsBetween(db, organisationId, week.from, week.to, undefined),
    analytics.appointmentsCreated(db, organisationId, week.from, week.to, undefined),
    analytics.sumAiVisitCharges(db, organisationId, undefined, visits),
    analytics.sumAllVisitCharges(db, organisationId, visits),
  ]);
  return { calls, bookings, aiBilledMinor, totalBilledMinor };
};

const buildReport = async (
  db: TenantDb,
  organisationId: string,
  clinic: repository.ReportClinic,
  week: ReportWeek,
): Promise<WeeklyReport> => {
  const previous = weekStarting(addDays(week.firstDay, -7), clinic.timeZone);
  const [now, before] = await Promise.all([
    facts(db, organisationId, week),
    facts(db, organisationId, previous),
  ]);
  return {
    clinicName: clinic.name,
    timeZone: clinic.timeZone,
    week,
    current: figuresOf(now),
    previous: figuresOf(before),
    callsByDay: callsByDay(now.calls, week, clinic.timeZone),
    previousCallsByDay: callsByDay(before.calls, previous, clinic.timeZone),
    needAttention: attentionCount(now.calls),
  };
};

/** Sends a built report. Outside any transaction. */
const deliver = async (
  mailer: Mailer,
  report: WeeklyReport,
  to: readonly string[],
): Promise<void> => {
  const pdf = await renderReportPdf(report);
  await mailer.send({
    to,
    subject: subjectOf(report),
    html: renderHtml(report),
    text: renderText(report),
    attachments: [
      {
        filename: `weekly-report-${report.week.firstDay}.pdf`,
        content: pdf,
        contentType: 'application/pdf',
      },
      LOGO_ATTACHMENT,
    ],
  });
};

const reachable = async (
  db: TenantDb,
  organisationId: string,
): Promise<repository.ReportClinic> => {
  const clinic = await repository.clinicForReport(db, organisationId);
  if (clinic === null) {
    throw new NotFoundError(
      `organisation ${organisationId} not reachable`,
      'That clinic was not found.',
    );
  }
  return clinic;
};

export type WeeklyReportSettingsView = repository.WeeklyReportSettings & {
  readonly emailConfigured: boolean;
};

export const getSettings = async (
  principal: Principal,
  organisationId: string,
  mailer: Mailer,
): Promise<WeeklyReportSettingsView> => {
  requirePermission('organisations', 'read', principal);
  const clinic = await withClinicScope(
    principal,
    organisationId,
    'weekly_report.settings.read',
    (db) => reachable(db, organisationId),
  );
  return { ...clinic.settings, emailConfigured: mailer.configured };
};

export const updateSettings = async (
  principal: Principal,
  organisationId: string,
  input: WeeklyReportSettingsInput,
): Promise<void> => {
  requirePermission('organisations', 'write', principal);
  await withClinicScope(principal, organisationId, 'weekly_report.settings.updated', async (db) => {
    const clinic = await reachable(db, organisationId);
    // Unique, in the order given: the same inbox twice would get the email twice.
    const recipients = [...new Set(input.recipients.map((address) => address.toLowerCase()))];
    await repository.saveSettings(db, organisationId, {
      enabled: input.enabled,
      recipients,
      lastSentWeek: clinic.settings.lastSentWeek,
    });
    await record(db, {
      organisationId,
      action: 'weekly_report.settings.updated',
      entityType: 'organisation',
      entityId: organisationId,
      metadata: { enabled: input.enabled, recipients: recipients.length },
    });
  });
};

/**
 * "Send a test now": last week's report, to the recipients as saved, now. Whether or not the
 * report is switched on, so the team can check it before the clinic ever receives one. It does
 * not count as the week's send.
 */
export const sendTest = async (
  principal: Principal,
  organisationId: string,
  mailer: Mailer,
  now: Date = new Date(),
): Promise<{
  readonly sentTo: number;
  readonly week: { readonly firstDay: string; readonly lastDay: string };
}> => {
  requirePermission('organisations', 'write', principal);

  const { report, recipients } = await withClinicScope(
    principal,
    organisationId,
    'weekly_report.test.read',
    async (db) => {
      const clinic = await reachable(db, organisationId);
      if (clinic.settings.recipients.length === 0) {
        throw new ValidationError(
          `organisation ${organisationId} has no weekly report recipients`,
          'Add at least one email address and save before sending a test.',
        );
      }
      // After the recipients: a clinic with nobody to send to is told that first.
      if (!mailer.configured) {
        throw new ServiceUnavailableError(
          'weekly report test with no mailbox configured',
          'Email is not set up on the server yet, so the report cannot be sent.',
        );
      }
      return {
        report: await buildReport(db, organisationId, clinic, lastFullWeek(now, clinic.timeZone)),
        recipients: clinic.settings.recipients,
      };
    },
  );

  await deliver(mailer, report, recipients);

  await withClinicScope(principal, organisationId, 'weekly_report.test.sent', (db) =>
    record(db, {
      organisationId,
      action: 'weekly_report.sent',
      entityType: 'organisation',
      entityId: organisationId,
      metadata: { week: report.week.firstDay, recipients: recipients.length, test: true },
    }),
  );

  return {
    sentTo: recipients.length,
    week: { firstDay: report.week.firstDay, lastDay: report.week.lastDay },
  };
};

/** Whether a clinic's report for last week is due now: from Monday 9:00 AM, until sent. */
export const isDue = (
  settings: repository.WeeklyReportSettings,
  now: Date,
  timeZone: string,
): boolean => {
  if (!settings.enabled || settings.recipients.length === 0) {
    return false;
  }
  const week = lastFullWeek(now, timeZone);
  if (settings.lastSentWeek === week.firstDay) {
    return false;
  }
  const today = clinicDayOf(now, timeZone);
  // On Monday, not before 9:00 AM. Later in the week it is late, and still worth sending.
  return weekdayOf(today) !== 'MONDAY' || zonedParts(now, timeZone).minuteOfDay >= SEND_FROM_MINUTE;
};

/**
 * The scheduled run, hourly. Sends each due clinic's report once, and records the week so the
 * next hours skip it. One clinic failing does not stop the others.
 */
export const sendDueReports = async (
  mailer: Mailer,
  now: Date = new Date(),
): Promise<{ readonly sent: number; readonly failed: number }> => {
  if (!mailer.configured) {
    return { sent: 0, failed: 0 };
  }
  const clinics = await asSystem('weekly-report-due-clinics', (db) =>
    repository.clinicsWithReportOn(db),
  );

  let sent = 0;
  let failed = 0;
  for (const organisationId of clinics) {
    try {
      const due = await withTenant({ organisationId }, async (db) => {
        const clinic = await reachable(db, organisationId);
        if (!isDue(clinic.settings, now, clinic.timeZone)) {
          return undefined;
        }
        const week = lastFullWeek(now, clinic.timeZone);
        return {
          report: await buildReport(db, organisationId, clinic, week),
          recipients: clinic.settings.recipients,
        };
      });
      if (due === undefined) {
        continue;
      }

      await deliver(mailer, due.report, due.recipients);

      await withTenant({ organisationId }, async (db) => {
        const clinic = await reachable(db, organisationId);
        await repository.saveSettings(db, organisationId, {
          ...clinic.settings,
          lastSentWeek: due.report.week.firstDay,
        });
        await record(db, {
          organisationId,
          action: 'weekly_report.sent',
          entityType: 'organisation',
          entityId: organisationId,
          metadata: {
            week: due.report.week.firstDay,
            recipients: due.recipients.length,
            test: false,
          },
        });
      });
      sent += 1;
    } catch (error) {
      failed += 1;
      logger.error({ err: error, organisationId }, 'weekly report not sent; the next hour retries');
    }
  }
  return { sent, failed };
};
