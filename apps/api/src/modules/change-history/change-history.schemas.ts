import { z } from 'zod';

/**
 * The Activity log's contract (D-044): a page of the clinic's change history, newest first.
 *
 * PHI-SENSITIVE. A change to a patient carries the values before and after it, so a page of
 * this is a page of patient data. Only the clinic owner may read it, and every read is audited.
 */

export const ACTOR_KINDS = ['USER', 'DEVICE', 'VOICE_AGENT', 'SYSTEM'] as const;
export const CHANGE_OPERATIONS = ['INSERT', 'UPDATE', 'DELETE'] as const;

export const listChangesQuerySchema = z.object({
  /** A table, as the history names it ("patients"). Letters and underscores only. */
  section: z
    .string()
    .regex(/^[a-z_]{1,60}$/)
    .optional(),
  /** Changes one person made. */
  actorUserId: z.uuid().optional(),
  /** Clinic-local days, inclusive. The service turns them into instants in the clinic's zone. */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** The id of the last entry on the previous page. */
  cursor: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  /** Saves per page. One save can hold several entries. */
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type ListChangesQuery = z.infer<typeof listChangesQuerySchema>;

const changeSchema = z.object({
  field: z.string(),
  /** The value as stored: a string, number, boolean, list, object or null. */
  before: z.unknown(),
  after: z.unknown(),
});

const changeEntrySchema = z.object({
  id: z.string(),
  changedAt: z.string(),
  /** The table, e.g. "patients". The dashboard words it. */
  section: z.string(),
  recordId: z.string().nullable(),
  /** A name for the record where one is known: the patient, doctor, service or user. */
  recordLabel: z.string().nullable(),
  operation: z.enum(CHANGE_OPERATIONS),
  /**
   * True when the entry is a replaced set compared old against new (a doctor's hours, a
   * visit's charges). Its values are already worded, and its fields are weekdays or
   * `added` and `removed`.
   */
  grouped: z.boolean(),
  changes: z.array(changeSchema),
  actor: z.object({
    kind: z.enum(ACTOR_KINDS),
    userId: z.string().nullable(),
    /** Null for a user outside the clinic, such as ClinicAI support. */
    name: z.string().nullable(),
    email: z.string().nullable(),
    role: z.string().nullable(),
    /** The clinic phone's label, for a change the phone app made. */
    deviceLabel: z.string().nullable(),
  }),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
});

export const changeListResponseSchema = z.object({
  items: z.array(changeEntrySchema),
  nextCursor: z.string().nullable(),
});

export type ChangeEntry = z.infer<typeof changeEntrySchema>;
export type ChangeListResponse = z.infer<typeof changeListResponseSchema>;
