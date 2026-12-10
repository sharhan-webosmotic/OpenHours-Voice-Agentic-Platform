import { z } from 'zod';
import {
  AI_HOURS_SOURCES,
  SIM_FORWARDING_STATUSES,
  SIM_SLOT_MAX,
  aiHoursChangesSchema,
  aiHoursFieldsSchema,
  e164Schema,
} from '@clinicai/shared';

/**
 * The CallFlow phone contract (D-034): what the app sends and what it gets back, and the
 * dashboard's view of the same phones. The written contract for the app team is
 * docs/features/callflow-devices.md, and the two must agree.
 *
 * Messages name the constraint, never the submitted value: a rejected sign-in body holds a
 * password.
 */

/** A short required text field from the phone. */
const requiredText = (max: number): z.ZodString => z.string().trim().min(1).max(max);

/** An optional text field, where an empty string means "not known" and is stored as null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional();

export const deviceDetailsSchema = z.object({
  manufacturer: requiredText(100),
  model: requiredText(100),
  androidVersion: requiredText(20),
  appVersion: requiredText(30),
});

export const simReportSchema = z.object({
  slot: z.number().int().min(1).max(SIM_SLOT_MAX),
  simName: optionalText(100),
  carrierName: optionalText(100),
  phoneNumber: e164Schema.nullable().optional(),
  forwardingStatus: z.enum(SIM_FORWARDING_STATUSES),
});

/** The phone's COMPLETE list of SIMs: a slot that is missing is a SIM no longer present. */
const simListSchema = z
  .array(simReportSchema)
  .max(SIM_SLOT_MAX)
  .refine((sims) => new Set(sims.map((sim) => sim.slot)).size === sims.length, {
    message: 'each slot may appear once',
  });

export const signInBodySchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(1024),
  /**
   * The phone's own identifier (Android's ANDROID_ID). Bounded and restricted to the
   * characters such ids use, because it is stored and compared as a key.
   */
  installId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/, 'must be 8 to 128 letters, digits, - or _'),
  label: z.string().trim().min(1).max(60).optional(),
  device: deviceDetailsSchema,
  sims: simListSchema,
});

export const deviceStateBodySchema = z.object({
  device: deviceDetailsSchema,
  sims: simListSchema,
});

const clinicSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** IANA zone. AI hours are clinic-local times in this zone, not the phone's. */
  timezone: z.string(),
});

export const signInResponseSchema = z.object({
  deviceId: z.uuid(),
  /** Returned once. Only its hash is stored. */
  deviceToken: z.string(),
  clinic: clinicSchema,
  serverTime: z.string(),
});

export const deviceStateResponseSchema = z.object({
  deviceId: z.uuid(),
  clinic: clinicSchema,
  serverTime: z.string(),
});

export const simViewSchema = z.object({
  id: z.uuid(),
  slot: z.number().int(),
  simName: z.string().nullable(),
  carrierName: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  forwardingStatus: z.enum(SIM_FORWARDING_STATUSES),
  verifiedAt: z.string().nullable(),
  /** The phone stopped reporting this SIM. Its AI hours are kept for when it returns. */
  removed: z.boolean(),
  updatedAt: z.string(),
});

/** Where a row was made or last changed: the phone itself, or the dashboard and by whom. */
const originSchema = z.object({
  source: z.enum(AI_HOURS_SOURCES),
  userName: z.string().nullable(),
});

export const aiHoursViewSchema = z.object({
  id: z.uuid(),
  deviceId: z.uuid(),
  simId: z.uuid(),
  simSlot: z.number().int(),
  name: z.string().nullable(),
  daysMask: z.number().int(),
  startMinute: z.number().int(),
  endMinute: z.number().int(),
  enabled: z.boolean(),
  version: z.number().int(),
  createdFrom: originSchema,
  updatedFrom: originSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const deviceAiHoursResponseSchema = z.object({
  timezone: z.string(),
  serverTime: z.string(),
  items: z.array(aiHoursViewSchema),
});

const versionSchema = z.number().int().min(1);

/** A new window from the phone. The phone chooses the id, so a resend never makes two. */
export const deviceCreateAiHoursBodySchema = aiHoursFieldsSchema.extend({
  id: z.uuid(),
  simSlot: z.number().int().min(1).max(SIM_SLOT_MAX),
});

export const deviceUpdateAiHoursBodySchema = aiHoursChangesSchema.extend({
  version: versionSchema,
  simSlot: z.number().int().min(1).max(SIM_SLOT_MAX).optional(),
});

export const dashboardCreateAiHoursBodySchema = aiHoursFieldsSchema.extend({
  simId: z.uuid(),
});

export const dashboardUpdateAiHoursBodySchema = aiHoursChangesSchema.extend({
  version: versionSchema,
  simId: z.uuid().optional(),
});

/** A delete names the version it saw, as an edit does. */
export const deleteAiHoursQuerySchema = z.object({
  version: z.coerce.number().int().min(1),
});

export const aiHoursParamsSchema = z.object({ aiHoursId: z.uuid() });

export const deviceParamsSchema = z.object({ deviceId: z.uuid() });

export const deviceAiHoursParamsSchema = z.object({
  deviceId: z.uuid(),
  aiHoursId: z.uuid(),
});

export const DEVICE_LIST_MAX_LIMIT = 100;

export const deviceListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(DEVICE_LIST_MAX_LIMIT).default(50),
  cursor: z.uuid().optional(),
});

export const deviceSummarySchema = z.object({
  id: z.uuid(),
  label: z.string(),
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  androidVersion: z.string().nullable(),
  appVersion: z.string().nullable(),
  signedIn: z.boolean(),
  /** The owner whose password signed the phone in. */
  signedInBy: z.string().nullable(),
  signedInAt: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
  createdAt: z.string(),
  sims: z.array(simViewSchema),
  aiHoursCount: z.number().int(),
});

export const deviceListResponseSchema = z.object({
  items: z.array(deviceSummarySchema),
  nextCursor: z.string().nullable(),
});

export const deviceDetailResponseSchema = deviceSummarySchema.extend({
  timezone: z.string(),
  aiHours: z.array(aiHoursViewSchema),
});

/** A short-lived presigned URL to the Android app's APK, and how long it lives. */
export const androidApkUrlResponseSchema = z.object({
  /** Signed for the one configured APK and nothing else. Never a path on our API (D-007). */
  url: z.string(),
  expiresInSeconds: z.number(),
});

export type SignInBody = z.infer<typeof signInBodySchema>;
export type DeviceStateBody = z.infer<typeof deviceStateBodySchema>;
export type DeviceDetails = z.infer<typeof deviceDetailsSchema>;
export type SimReport = z.infer<typeof simReportSchema>;
export type SignInResponse = z.infer<typeof signInResponseSchema>;
export type DeviceStateResponse = z.infer<typeof deviceStateResponseSchema>;
export type SimView = z.infer<typeof simViewSchema>;
export type AiHoursView = z.infer<typeof aiHoursViewSchema>;
export type DeviceAiHoursResponse = z.infer<typeof deviceAiHoursResponseSchema>;
export type DeviceCreateAiHoursBody = z.infer<typeof deviceCreateAiHoursBodySchema>;
export type DeviceUpdateAiHoursBody = z.infer<typeof deviceUpdateAiHoursBodySchema>;
export type DashboardCreateAiHoursBody = z.infer<typeof dashboardCreateAiHoursBodySchema>;
export type DashboardUpdateAiHoursBody = z.infer<typeof dashboardUpdateAiHoursBodySchema>;
export type DeleteAiHoursQuery = z.infer<typeof deleteAiHoursQuerySchema>;
export type AiHoursParams = z.infer<typeof aiHoursParamsSchema>;
export type DeviceParams = z.infer<typeof deviceParamsSchema>;
export type DeviceAiHoursParams = z.infer<typeof deviceAiHoursParamsSchema>;
export type DeviceListQuery = z.infer<typeof deviceListQuerySchema>;
export type DeviceSummary = z.infer<typeof deviceSummarySchema>;
export type DeviceListResponse = z.infer<typeof deviceListResponseSchema>;
export type DeviceDetailResponse = z.infer<typeof deviceDetailResponseSchema>;
export type AndroidApkUrl = z.infer<typeof androidApkUrlResponseSchema>;
