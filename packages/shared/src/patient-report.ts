import { PRESCRIPTION_FILE_MAX_BYTES, PRESCRIPTION_FILE_TYPES } from './visit.js';

/**
 * Previous medical reports a patient brings (D-028): the same files, the same checks and the
 * same storage as a prescription (D-024), so the two cannot drift apart.
 */

/** What a report file may be. The API checks the file's own bytes, not just this label. */
export const PATIENT_REPORT_FILE_TYPES = PRESCRIPTION_FILE_TYPES;

/** 10 MB each, as a prescription. The database holds the same bound. */
export const PATIENT_REPORT_FILE_MAX_BYTES = PRESCRIPTION_FILE_MAX_BYTES;

/** How many files one selection may hold. Each is still its own request. */
export const PATIENT_REPORTS_PER_SELECTION = 5;
