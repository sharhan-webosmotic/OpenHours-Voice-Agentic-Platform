import { WEEKDAYS } from '@clinicai/shared';
import { z } from 'zod';

/** At most this many people receive a clinic's weekly report. */
export const WEEKLY_REPORT_MAX_RECIPIENTS = 5;

export const organisationParamsSchema = z.object({ organisationId: z.uuid() });
export type OrganisationParams = z.infer<typeof organisationParamsSchema>;

/** On the clinic's clock, and on a quarter hour, because the scheduled run fires on those. */
const sendTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, 'choose a time on a quarter hour');

/**
 * The switch, who receives the report, and the day and time it leaves (D-048), set by the platform team in the admin console.
 * Switching it on needs somebody to send it to.
 */
export const weeklyReportSettingsSchema = z
  .object({
    enabled: z.boolean(),
    recipients: z.array(z.email().trim().max(254)).max(WEEKLY_REPORT_MAX_RECIPIENTS),
    sendDay: z.enum(WEEKDAYS),
    sendTime: sendTimeSchema,
  })
  .refine((value) => !value.enabled || value.recipients.length > 0, {
    message: 'add at least one email address to switch the report on',
    path: ['recipients'],
  });

export type WeeklyReportSettingsInput = z.infer<typeof weeklyReportSettingsSchema>;

export const weeklyReportSettingsResponseSchema = z.object({
  enabled: z.boolean(),
  recipients: z.array(z.string()),
  sendDay: z.enum(WEEKDAYS),
  sendTime: z.string(),
  /** The clinic's zone, which `sendDay` and `sendTime` are in. */
  timeZone: z.string(),
  /** When the next report leaves and which week it covers, or null while it is off. */
  nextSend: z
    .object({
      at: z.iso.datetime(),
      week: z.object({ firstDay: z.string(), lastDay: z.string() }),
    })
    .nullable(),
  /** The Monday of the last week sent, or null. */
  lastSentWeek: z.string().nullable(),
  /** Whether a mailbox is set up on the server: nothing can be sent until it is. */
  emailConfigured: z.boolean(),
});

export const weeklyReportTestResponseSchema = z.object({
  sentTo: z.number().int().nonnegative(),
  week: z.object({ firstDay: z.string(), lastDay: z.string() }),
});
