import { PATIENT_IMPORT_MAX_BYTES, type PatientInput } from '@clinicai/shared';
import { ValidationError } from '../../common/errors.js';
import { organisationInScope } from '../../common/organisation-scope.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { withOrganisationScope } from '../../db/principal-scope.js';
import { record } from '../audit/audit.service.js';
import { createWithin } from '../patients/patients.service.js';
import { buildTemplate, parseWorkbook, type ParsedRow } from './patient-import.parse.js';
import * as repository from './patient-import.repository.js';

/**
 * Importing patients from an Excel file (D-030), through the same create the Add Patient form
 * uses, so an imported patient is audited and stored exactly as a typed one.
 *
 * TWO PASSES. `dryRun` reads and checks the file and says what an import would do, row by
 * row, and writes nothing. The real import repeats every check, because the file is sent
 * again and nothing from the first pass is trusted, then creates the new patients in ONE
 * transaction: a failure part way leaves no half-imported list.
 *
 * A DUPLICATE is the same name and the same phone, ignoring case and spacing in the name, as a
 * patient already registered or an earlier row of the file. The same phone with another name
 * is NOT a duplicate: families share a number, and the clinic registers each of them.
 */

export type ImportSkip = {
  readonly row: number;
  readonly reason: 'ALREADY_REGISTERED' | 'DUPLICATE_IN_FILE';
};

export type ImportProblem = Extract<ParsedRow, { ok: false }>;

export type ImportSummary = {
  readonly dryRun: boolean;
  readonly totalRows: number;
  /** Rows that are, or on a dry run would be, new patients. */
  readonly toCreate: number;
  /** Patients actually created. Zero on a dry run. */
  readonly created: number;
  readonly skipped: readonly ImportSkip[];
  readonly invalid: readonly { readonly row: number; readonly errors: ImportProblem['errors'] }[];
};

const nameKey = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, ' ');
const keyOf = (phone: string, name: string): string => `${phone}|${nameKey(name)}`;

export const importPatients = async (
  principal: Principal,
  bytes: Uint8Array,
  dryRun: boolean,
): Promise<ImportSummary> => {
  requirePermission('patients', 'write', principal);
  const organisationId = organisationInScope(principal, undefined);

  if (bytes.length === 0 || bytes.length > PATIENT_IMPORT_MAX_BYTES) {
    throw new ValidationError(
      `patient import of ${String(bytes.length)} bytes`,
      'The file must be an Excel workbook of up to 2 MB.',
      [{ field: 'body', message: 'must be between 1 byte and 2 MB' }],
    );
  }

  // Parsed before any transaction opens: reading a workbook must not hold a connection.
  const rows = await parseWorkbook(bytes);
  const valid = rows.filter((row): row is Extract<ParsedRow, { ok: true }> => row.ok);
  const invalid = rows
    .filter((row): row is ImportProblem => !row.ok)
    .map((row) => ({ row: row.row, errors: row.errors }));

  return withOrganisationScope(principal, organisationId, 'patients.import', async (db) => {
    const registered = await repository.registeredOnPhones(db, organisationId, [
      ...new Set(valid.map((row) => row.input.phone)),
    ]);
    const seen = new Set(registered.map((patient) => keyOf(patient.phone, patient.fullName)));
    const inFile = new Set<string>();

    const skipped: ImportSkip[] = [];
    const toCreate: { readonly row: number; readonly input: PatientInput }[] = [];
    for (const row of valid) {
      const key = keyOf(row.input.phone, row.input.fullName);
      if (seen.has(key)) {
        skipped.push({ row: row.row, reason: 'ALREADY_REGISTERED' });
      } else if (inFile.has(key)) {
        skipped.push({ row: row.row, reason: 'DUPLICATE_IN_FILE' });
      } else {
        inFile.add(key);
        toCreate.push(row);
      }
    }

    if (!dryRun) {
      for (const row of toCreate) {
        await createWithin(db, principal, organisationId, row.input);
      }
    }

    await record(db, {
      action: 'patient.imported',
      entityType: 'patient',
      // Counts only: which rows and how many, never a value from one.
      metadata: {
        dryRun,
        rowCount: rows.length,
        createdCount: dryRun ? 0 : toCreate.length,
        skippedCount: skipped.length,
        invalidCount: invalid.length,
      },
    });

    return {
      dryRun,
      totalRows: rows.length,
      toCreate: toCreate.length,
      created: dryRun ? 0 : toCreate.length,
      skipped,
      invalid,
    };
  });
};

/** The template, as the file itself: small and the same for every clinic. */
export const importTemplate = async (
  principal: Principal,
): Promise<{ readonly fileName: string; readonly contentBase64: string }> => {
  requirePermission('patients', 'write', principal);
  return {
    fileName: 'patient-import-template.xlsx',
    contentBase64: (await buildTemplate()).toString('base64'),
  };
};
