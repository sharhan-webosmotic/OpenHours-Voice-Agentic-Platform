import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { renderWith, stubClient, toasts, user, type StubRoutes } from '../../test-support/harness';
import { baseRoutes, PATIENT_ID, REPORT_ID } from '../../test-support/fixtures';
import { PatientsPage } from './PatientsPage';
import { PatientProfilePage } from './PatientProfilePage';
import type { PDFDocumentLoadingTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { openPdf } from '../../components/document-viewer/pdf';

// pdf.js has no canvas to draw on in jsdom; the viewer's own tests cover the drawing side.
vi.mock('../../components/document-viewer/pdf', () => ({ openPdf: vi.fn() }));

/**
 * Previous medical reports (D-028) and the contact number, which a new patient is no longer
 * asked for but an existing one can still be given (2026-11-30).
 *
 * The stub matches the longest path prefix and ignores bodies, so a report upload is its own
 * route, and these assert what was SENT: the file itself, to the right patient, once.
 */

type Role = 'CLINIC_OWNER' | 'SUPER_ADMIN' | 'DOCTOR' | 'STAFF';

const NEW_PATIENT_ID = '0199ff00-0000-7000-8000-00000000f444';
const reportsPath = (patientId: string) => `/api/v1/patients/${patientId}/reports`;

const signedIn = (routes: StubRoutes = baseRoutes, role: Role = 'CLINIC_OWNER') =>
  stubClient({ user: user(role), bootSucceeds: true, routes });

const pdf = (name = 'blood-test.pdf') =>
  new File(['%PDF-1.7 synthetic'], name, { type: 'application/pdf' });

const sent = (stub: ReturnType<typeof signedIn>, method: string, path: string) =>
  stub.calls.requests.filter((request) => request.method === method && request.path === path);

const renderProfile = (stub: ReturnType<typeof signedIn>) =>
  renderWith(
    <Routes>
      <Route path="/patients/:patientId" element={<PatientProfilePage />} />
    </Routes>,
    stub,
    [`/patients/${PATIENT_ID}`],
  );

const fillNewPatient = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /Add Patient/ }));
  await userEvent.type(screen.getByLabelText('Full name'), 'Test Patient Two');
  await userEvent.type(screen.getByLabelText('Phone number'), '98765 43210');
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('attaching previous reports to a new patient', () => {
  it('saves the patient, then sends each chosen file to that patient', async () => {
    const stub = signedIn({
      ...baseRoutes,
      'POST /api/v1/patients': { status: 201, body: { patientId: NEW_PATIENT_ID } },
      [`POST ${reportsPath(NEW_PATIENT_ID)}`]: { status: 201, body: { reportId: REPORT_ID } },
    });
    renderWith(<PatientsPage />, stub);

    await fillNewPatient();
    const first = pdf();
    const second = new File(['jpeg'], 'xray.jpg', { type: 'image/jpeg' });
    await userEvent.upload(screen.getByLabelText('Previous reports'), [first, second]);
    expect(
      within(screen.getByRole('list', { name: 'Chosen reports' })).getAllByRole('listitem'),
    ).toHaveLength(2);

    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(sent(stub, 'POST', '/api/v1/patients')).toHaveLength(1);
    const uploads = sent(stub, 'POST', reportsPath(NEW_PATIENT_ID));
    expect(uploads.map((request) => request.body)).toEqual([first, second]);
  });

  it('keeps the patient saved and retries only the failed file, never creating twice', async () => {
    const routes: Record<string, { status?: number; body?: unknown }> = {
      ...baseRoutes,
      'POST /api/v1/patients': { status: 201, body: { patientId: NEW_PATIENT_ID } },
      [`POST ${reportsPath(NEW_PATIENT_ID)}`]: {
        status: 503,
        body: {
          type: 'about:blank',
          title: 'Unavailable',
          status: 503,
          detail: 'Storage is down.',
        },
      },
    };
    const stub = signedIn(routes);
    renderWith(<PatientsPage />, stub);

    await fillNewPatient();
    await userEvent.upload(screen.getByLabelText('Previous reports'), pdf());
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    expect(
      await screen.findByText(/The patient was saved, but 1 of 1 reports/),
    ).toBeInTheDocument();
    expect(
      await toasts().findByText('The patient was saved, but some reports were not uploaded.'),
    ).toHaveTextContent(/^Error:/);
    expect(screen.getByLabelText('Full name')).toBeDisabled();

    routes[`POST ${reportsPath(NEW_PATIENT_ID)}`] = { status: 201, body: { reportId: REPORT_ID } };
    await userEvent.click(screen.getByRole('button', { name: 'Retry upload' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(sent(stub, 'POST', '/api/v1/patients')).toHaveLength(1);
    /**
     * Three: the transport retries a 5xx once by itself (lib/baseQuery.ts), so the failed
     * upload was two attempts, and the person's retry is the third. One create throughout.
     */
    expect(sent(stub, 'POST', reportsPath(NEW_PATIENT_ID))).toHaveLength(3);
  });

  it('leaves out a file that is not a photo or a PDF, and says which', async () => {
    const stub = signedIn();
    renderWith(<PatientsPage />, stub);
    const typing = userEvent.setup({ applyAccept: false });

    await fillNewPatient();
    await typing.upload(
      screen.getByLabelText('Previous reports'),
      new File(['notes'], 'notes.txt', { type: 'text/plain' }),
    );

    expect(
      screen.getByText('notes.txt is not a photo (JPEG or PNG) or a PDF.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Chosen reports' })).not.toBeInTheDocument();
  });

  it('takes a file back off the list before saving', async () => {
    renderWith(<PatientsPage />, signedIn());

    await fillNewPatient();
    await userEvent.upload(screen.getByLabelText('Previous reports'), pdf());
    await userEvent.click(screen.getByRole('button', { name: 'Remove blood-test.pdf' }));

    expect(screen.queryByRole('list', { name: 'Chosen reports' })).not.toBeInTheDocument();
  });
});

describe('previous reports on the profile', () => {
  it('lists each report with what it is, who added it and when, and no file name', async () => {
    renderProfile(signedIn());

    const list = await screen.findByRole('list', { name: 'Previous reports' });
    expect(within(list).getByText('PDF report')).toBeInTheDocument();
    expect(within(list).getByText(/Added 2 Nov 2026 by Test Owner · 240 KB/)).toBeInTheDocument();
  });

  it('opens a report in the viewer, from a link fetched at the click', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    vi.mocked(openPdf).mockReturnValue(
      // Only what the viewer touches: a one-page document whose page draws at once.
      {
        promise: Promise.resolve({
          numPages: 1,
          getPage: () =>
            Promise.resolve({
              rotate: 0,
              getViewport: () => ({ width: 600, height: 800 }),
              render: () => ({ promise: Promise.resolve(), cancel: () => undefined }),
            }),
        }),
        destroy: () => Promise.resolve(),
      } as unknown as PDFDocumentLoadingTask,
    );
    const stub = signedIn({
      ...baseRoutes,
      [`GET /api/v1/patient-reports/${REPORT_ID}/file-url`]: {
        body: { url: 'https://storage.test/report.pdf?signature=stub', expiresInSeconds: 300 },
      },
    });
    renderProfile(stub);

    const list = await screen.findByRole('list', { name: 'Previous reports' });
    await userEvent.click(within(list).getByRole('button', { name: 'View' }));

    const viewer = await screen.findByRole('dialog', { name: 'PDF report' });
    expect(await within(viewer).findByRole('img', { name: 'Page 1 of 1' })).toBeInTheDocument();
    expect(openPdf).toHaveBeenCalledWith('https://storage.test/report.pdf?signature=stub');
    // In the dashboard, not a new tab.
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('uploads more reports from the profile', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`POST ${reportsPath(PATIENT_ID)}`]: { status: 201, body: { reportId: REPORT_ID } },
    });
    renderProfile(stub);
    const file = pdf();

    await userEvent.upload(await screen.findByLabelText('Upload reports'), file);

    expect(await toasts().findByText('1 report uploaded')).toHaveTextContent(/^Done:/);
    expect(sent(stub, 'POST', reportsPath(PATIENT_ID)).map((request) => request.body)).toEqual([
      file,
    ]);
  });

  // Every upload says its limits before a file is chosen (2026-12-09).
  it('states the file types, the size limit and how many at a time, beside the upload', async () => {
    renderProfile(signedIn());

    expect(
      await screen.findByText(/JPEG, PNG or PDF, up to 10 MB each, 5 at a time./),
    ).toBeInTheDocument();
  });

  it('says an empty file is empty, not too large, and sends nothing', async () => {
    const stub = signedIn();
    renderProfile(stub);

    await userEvent.upload(
      await screen.findByLabelText('Upload reports'),
      new File([], 'blank.pdf', { type: 'application/pdf' }),
    );

    expect(await screen.findByText('blank.pdf is empty.')).toBeInTheDocument();
    expect(screen.queryByText(/larger than 10 MB/)).not.toBeInTheDocument();
    expect(sent(stub, 'POST', reportsPath(PATIENT_ID))).toHaveLength(0);
  });

  it('says plainly when there are none yet', async () => {
    renderProfile(
      signedIn({ ...baseRoutes, [`GET ${reportsPath(PATIENT_ID)}`]: { body: { items: [] } } }),
    );

    expect(await screen.findByText(/No previous reports yet\./)).toBeInTheDocument();
  });

  it('is not shown to a platform role, which may not read reports', async () => {
    const stub = signedIn(baseRoutes, 'SUPER_ADMIN');
    renderProfile(stub);

    await screen.findByText('Patient timeline');
    expect(screen.queryByText('Previous reports')).not.toBeInTheDocument();
    expect(sent(stub, 'GET', reportsPath(PATIENT_ID))).toHaveLength(0);
  });
});

describe('the contact number on an existing patient', () => {
  it('is still edited, and sent in E.164', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`PATCH /api/v1/patients/${PATIENT_ID}`]: { status: 204 },
    });
    renderProfile(stub);

    await userEvent.click(await screen.findByRole('button', { name: /Edit patient/ }));
    const contact = screen.getByLabelText('Contact number');
    await userEvent.clear(contact);
    await userEvent.type(contact, '91234 56789');
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    await waitFor(() => {
      const [patch] = sent(stub, 'PATCH', `/api/v1/patients/${PATIENT_ID}`);
      expect(patch?.body).toMatchObject({ contactPhone: '+919123456789' });
    });
  });

  it('refuses a contact number nobody could ring before sending anything', async () => {
    const stub = signedIn();
    renderProfile(stub);

    await userEvent.click(await screen.findByRole('button', { name: /Edit patient/ }));
    const contact = screen.getByLabelText('Contact number');
    await userEvent.clear(contact);
    await userEvent.type(contact, '12345');
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    expect(await screen.findByText(/must be a usable phone number/)).toBeInTheDocument();
    expect(stub.calls.requests.some((request) => request.method === 'PATCH')).toBe(false);
  });

  it('offers no report picker when editing: reports are added from the profile', async () => {
    renderProfile(signedIn());

    await userEvent.click(await screen.findByRole('button', { name: /Edit patient/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit patient' });

    expect(within(dialog).queryByLabelText('Previous reports')).not.toBeInTheDocument();
  });
});
