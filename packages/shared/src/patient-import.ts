/**
 * Importing patients from an Excel file (D-030): the columns, the limits and the file type,
 * shared by the API that reads the file and the dashboard that offers the template.
 *
 * THE SAME FIELDS AS THE ADD PATIENT FORM, validated by the same `patientSchema`, so a row in
 * a spreadsheet and a patient typed in by hand are held to one set of rules.
 */

/** The `.xlsx` type. The older binary `.xls` is not read: save it as `.xlsx` first. */
export const PATIENT_IMPORT_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** 2 MB: a thousand patients is well under 200 KB. */
export const PATIENT_IMPORT_MAX_BYTES = 2 * 1024 * 1024;

/** Rows one import may hold. A clinic moving a bigger list over imports it in parts. */
export const PATIENT_IMPORT_MAX_ROWS = 1000;

/**
 * The columns, in the template's order. `field` is the patient field each fills, `header` is
 * the template's heading, and `aliases` are other headings read as the same column, matched
 * without regard to case or spacing. Only the name and the phone are required.
 */
export const PATIENT_IMPORT_COLUMNS = [
  { field: 'fullName', header: 'Full name', aliases: ['name', 'patient name'], required: true },
  {
    field: 'phone',
    header: 'Phone',
    aliases: ['phone number', 'mobile', 'mobile number'],
    required: true,
  },
  {
    field: 'dateOfBirth',
    header: 'Date of birth',
    aliases: ['dob', 'birth date'],
    required: false,
  },
  // Shown as Gender (2026-12-16, the clinic's wording). A file with the old Sex heading still reads.
  { field: 'sex', header: 'Gender', aliases: ['sex'], required: false },
  { field: 'email', header: 'Email', aliases: ['email address', 'e-mail'], required: false },
  {
    field: 'contactPhone',
    header: 'Contact number',
    aliases: ['contact', 'contact phone', 'alternate number', 'alternate phone'],
    required: false,
  },
  { field: 'notes', header: 'Notes', aliases: ['note', 'remarks'], required: false },
] as const;

export type PatientImportField = (typeof PATIENT_IMPORT_COLUMNS)[number]['field'];
