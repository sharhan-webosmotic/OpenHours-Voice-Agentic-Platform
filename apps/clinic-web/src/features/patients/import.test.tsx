import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PatientImportSummary } from '@clinicai/api-client';
import { PATIENT_IMPORT_CONTENT_TYPE } from '@clinicai/shared';
import { renderWith, stubClient, user, type StubRoutes } from '../../test-support/harness';
import { baseRoutes } from '../../test-support/fixtures';
import { PatientsPage } from './PatientsPage';

/**
 * Importing patients from Excel (D-030), and the directory's Phone column (2026-11-30).
 *
 * The API reads the file and applies every rule; these assert that the page checks before it
 * imports, sends the workbook as one, and shows what came back by row number.
 */

const IMPORT_PATH = '/api/v1/patients/import';

const checked: PatientImportSummary = {
  dryRun: true,
  totalRows: 4,
  toCreate: 2,
  created: 0,
  skipped: [{ row: 4, reason: 'DUPLICATE_IN_FILE' }],
  invalid: [{ row: 5, errors: [{ field: 'phone', message: 'must be a usable phone number' }] }],
};

const routes: StubRoutes = {
  ...baseRoutes,
  // The stub ignores the query string, so the dry run and the import share this answer and
  // the tests read `dryRun` from what was sent.
  [`POST ${IMPORT_PATH}`]: { body: checked },
  'GET /api/v1/patients/import-template': {
    body: { fileName: 'patient-import-template.xlsx', contentBase64: 'UEsDBA==' },
  },
};

const signedIn = (role: 'CLINIC_OWNER' | 'DOCTOR' = 'CLINIC_OWNER', extra: StubRoutes = {}) =>
  stubClient({ user: user(role), bootSucceeds: true, routes: { ...routes, ...extra } });

const workbook = (name = 'patients.xlsx') =>
  new File(['PK synthetic'], name, { type: PATIENT_IMPORT_CONTENT_TYPE });

const imports = (stub: ReturnType<typeof signedIn>) =>
  stub.calls.requests.filter(
    (request) => request.method === 'POST' && request.path.startsWith(IMPORT_PATH),
  );

const openDialog = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /Import Patients/ }));
  return screen.findByRole('dialog', { name: 'Import patients' });
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('importing patients', () => {
  it('checks the file first, showing by row what will and will not be added', async () => {
    const stub = signedIn();
    renderWith(<PatientsPage />, stub);
    const dialog = await openDialog();

    await userEvent.upload(within(dialog).getByLabelText(/Choose the Excel file/), workbook());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Check file' }));

    const result = await within(dialog).findByRole('region', { name: 'Check result' });
    expect(within(result).getByText('Will be added').nextSibling).toHaveTextContent('2');
    expect(within(result).getByText(/Phone must be a usable phone number/)).toBeInTheDocument();
    expect(within(result).getByText(/repeats an earlier row/)).toBeInTheDocument();

    const [sent] = imports(stub);
    expect(sent?.path).toBe(`${IMPORT_PATH}?dryRun=true`);
    expect(sent?.body).toBeInstanceOf(Blob);
    expect((sent?.body as Blob).type).toBe(PATIENT_IMPORT_CONTENT_TYPE);
  });

  it('imports only after the check, and says how many were added', async () => {
    // Its own table, so the import can answer differently from the check that came before.
    const table: Record<string, { readonly body?: unknown }> = { ...routes };
    const stub = stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true, routes: table });
    renderWith(<PatientsPage />, stub);
    const dialog = await openDialog();

    await userEvent.upload(within(dialog).getByLabelText(/Choose the Excel file/), workbook());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Check file' }));
    await within(dialog).findByRole('region', { name: 'Check result' });

    table[`POST ${IMPORT_PATH}`] = { body: { ...checked, dryRun: false, created: 2 } };
    await userEvent.click(within(dialog).getByRole('button', { name: 'Import 2 patients' }));

    expect(await within(dialog).findByText('2 patients imported')).toBeInTheDocument();
    expect(imports(stub).map((request) => request.path)).toEqual([
      `${IMPORT_PATH}?dryRun=true`,
      `${IMPORT_PATH}?dryRun=false`,
    ]);
  });

  it('refuses a file that is not .xlsx before sending anything', async () => {
    const stub = signedIn();
    renderWith(<PatientsPage />, stub);
    const dialog = await openDialog();
    const typing = userEvent.setup({ applyAccept: false });

    await typing.upload(
      within(dialog).getByLabelText(/Choose the Excel file/),
      new File(['name,phone'], 'patients.csv', { type: 'text/csv' }),
    );

    expect(within(dialog).getByText(/saved as .xlsx/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Check file' })).toBeDisabled();
    expect(imports(stub)).toHaveLength(0);
  });

  it('offers nothing to import when the check found no new patients', async () => {
    renderWith(
      <PatientsPage />,
      signedIn('CLINIC_OWNER', {
        [`POST ${IMPORT_PATH}`]: { body: { ...checked, toCreate: 0 } },
      }),
    );
    const dialog = await openDialog();

    await userEvent.upload(within(dialog).getByLabelText(/Choose the Excel file/), workbook());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Check file' }));

    expect(await within(dialog).findByRole('button', { name: 'Nothing to import' })).toBeDisabled();
  });

  it('says the template explains its columns on the sheet itself', async () => {
    renderWith(<PatientsPage />, signedIn());
    const dialog = await openDialog();

    expect(within(dialog).getByText(/top of the sheet explains each column/)).toBeInTheDocument();
  });

  it('downloads the template', async () => {
    vi.stubGlobal(
      'URL',
      Object.assign(Object.create(URL) as typeof URL, {
        createObjectURL: vi.fn(() => 'blob:template'),
        revokeObjectURL: vi.fn(),
      }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    renderWith(<PatientsPage />, signedIn());
    const dialog = await openDialog();

    await userEvent.click(within(dialog).getByRole('button', { name: /Download template/ }));

    await waitFor(() => {
      expect(click).toHaveBeenCalled();
    });
  });

  it('is not offered to a role that may not add patients', async () => {
    renderWith(<PatientsPage />, signedIn('DOCTOR'));

    await screen.findByText('Test Patient One');
    expect(screen.queryByRole('button', { name: /Import Patients/ })).not.toBeInTheDocument();
  });
});

describe('the patient directory', () => {
  it('heads the number column Phone, not Contact', async () => {
    renderWith(<PatientsPage />, signedIn());

    expect(await screen.findByRole('columnheader', { name: 'Phone' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Contact' })).not.toBeInTheDocument();
  });
});
