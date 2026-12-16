import { z } from 'zod';
import { REPORT_TYPES } from '@clinicai/shared';

export const reportParamsSchema = z.object({ type: z.enum(REPORT_TYPES) });

const columnSchema = z.object({
  key: z.string(),
  label: z.string(),
  /** A relative width, so the preview and the PDF give each column the same share. */
  width: z.number(),
  /**
   * The key of a second value printed under this column's own, smaller and muted, so related
   * values share a cell: a time under its date, a phone under its name. Absent for one value.
   */
  secondary: z.string().optional(),
});

/**
 * A run of consecutive rows under one heading, in the rows' order: the appointments report
 * groups its rows by doctor. `label` is the heading, `detail` the count beside it, and
 * `rowCount` how many rows the group holds.
 */
const groupSchema = z.object({
  label: z.string(),
  detail: z.string(),
  rowCount: z.number().int(),
});

/**
 * A report, already written out: every cell is the text both the preview and the PDF print,
 * formatted on the server in the clinic's time zone (D-029).
 */
export const reportDocumentSchema = z.object({
  type: z.enum(REPORT_TYPES),
  title: z.string(),
  clinicName: z.string(),
  from: z.string(),
  to: z.string(),
  /** "01 Nov 2026 to 30 Nov 2026", as the PDF's header prints it. */
  rangeLabel: z.string(),
  timeZone: z.string(),
  generatedAt: z.string(),
  generatedAtLabel: z.string(),
  summary: z.array(z.object({ label: z.string(), value: z.string() })),
  columns: z.array(columnSchema),
  rows: z.array(z.record(z.string(), z.string())),
  /**
   * The appointment each row is, in the rows' order, so the preview and the PDF can link a row
   * to it. Ids only, never a value from the row. The appointments report alone has them.
   */
  rowIds: z.array(z.string()).optional(),
  /**
   * The rows' groups, in order, covering every row once. Absent for a report that is one list.
   * The appointments report alone has them.
   */
  groups: z.array(groupSchema).optional(),
  rowCount: z.number().int(),
  /** True when the range held more rows than one report takes. */
  truncated: z.boolean(),
});

/** An exported report file, the PDF or the Excel workbook, delivered the same way. */
export const reportFileResponseSchema = z.discriminatedUnion('delivery', [
  z.object({
    delivery: z.literal('url'),
    fileName: z.string(),
    url: z.string(),
    expiresInSeconds: z.number(),
  }),
  z.object({
    delivery: z.literal('inline'),
    fileName: z.string(),
    /** The file itself, base64. Only when no object storage is configured (D-029). */
    contentBase64: z.string(),
  }),
]);

export type ReportParams = z.infer<typeof reportParamsSchema>;
export type ReportDocument = z.infer<typeof reportDocumentSchema>;
export type ReportColumn = z.infer<typeof columnSchema>;
export type ReportGroup = z.infer<typeof groupSchema>;
export type ReportFileResponse = z.infer<typeof reportFileResponseSchema>;
