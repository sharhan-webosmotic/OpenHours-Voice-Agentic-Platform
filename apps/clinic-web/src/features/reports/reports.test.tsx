import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReportDocument } from '@clinicai/api-client';
import {
  chooseOption,
  renderWith,
  stubClient,
  toasts,
  user,
  type StubRoutes,
} from '../../test-support/harness';
import { APPOINTMENT_ID, baseRoutes } from '../../test-support/fixtures';
import { clinicToday, formatShortDay } from '../../lib/clinicTime';
import { pickDate } from '../../test-support/datePicker';
import { ReportsPage } from './ReportsPage';

/**
 * The Reports page (D-029): choose, preview, download. The API formats every cell, so these
 * assert that the page asks for the right report and shows what came back as it came.
 */

const document_: ReportDocument = {
  type: 'appointments',
  title: 'Appointments report',
  clinicName: 'Test Clinic',
  from: '2026-11-01',
  to: '2026-11-30',
  rangeLabel: '01 Nov 2026 to 30 Nov 2026',
  timeZone: 'Asia/Kolkata',
  generatedAt: '2026-11-30T06:00:00.000Z',
  generatedAtLabel: '30 Nov 2026, 11:30 am',
  summary: [
    { label: 'Appointments', value: '2' },
    { label: 'First visits', value: '1' },
  ],
  columns: [
    { key: 'date', label: 'Date', width: 1 },
    { key: 'patient', label: 'Patient', width: 2 },
    { key: 'visitType', label: 'Visit type', width: 1 },
  ],
  rows: [
    { date: '02 Nov 2026', patient: 'Test Patient One', visitType: 'First visit' },
    { date: '16 Nov 2026', patient: 'Test Patient One', visitType: 'Follow-up' },
  ],
  rowCount: 2,
  truncated: false,
};

const routes = (extra: StubRoutes = {}): StubRoutes => ({
  ...baseRoutes,
  'GET /api/v1/reports/appointments': { body: document_ },
  'GET /api/v1/reports/appointments/pdf': {
    body: {
      delivery: 'inline',
      fileName: 'appointments-report.pdf',
      contentBase64: 'JVBERi0xLjc=',
    },
  },
  'GET /api/v1/reports/appointments/xlsx': {
    body: {
      delivery: 'inline',
      fileName: 'appointments-report.xlsx',
      contentBase64: 'UEsDBA==',
    },
  },
  ...extra,
});

const signedIn = (extra: StubRoutes = {}) =>
  stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true, routes: routes(extra) });

/** The start first, because the end's calendar offers no day before the start. */
const setRange = async (from: string, to: string): Promise<void> => {
  await pickDate(screen.getByLabelText('From'), from);
  await pickDate(screen.getByLabelText('To'), to);
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A report long enough to page through: 60 synthetic appointments. */
const long: ReportDocument = {
  ...document_,
  rows: Array.from({ length: 60 }, (_, index) => ({
    date: '02 Nov 2026',
    patient: `Test Patient ${String(index + 1)}`,
    visitType: 'Follow-up',
  })),
  rowCount: 60,
};

const bodyRows = (preview: HTMLElement): HTMLElement[] =>
  within(preview).getAllByRole('row').slice(1);

describe('the reports page', () => {
  it('asks for the chosen report and period, and shows it with its summary', async () => {
    const stub = signedIn();
    renderWith(<ReportsPage />, stub, ['/reports']);

    await userEvent.click(await screen.findByRole('radio', { name: 'Appointments' }));
    await setRange('2026-11-01', '2026-11-30');

    // No Preview button: the picked period is the report shown.
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    const preview = await screen.findByRole('article', { name: 'Appointments report preview' });
    expect(
      await within(preview).findByText('Period: 01 Nov 2026 to 30 Nov 2026', { exact: false }),
    ).toBeInTheDocument();
    expect(within(preview).getByText('First visits')).toBeInTheDocument();
    expect(within(preview).getAllByRole('row')).toHaveLength(3);
    expect(
      stub.calls.requests.some(
        (request) => request.path === '/api/v1/reports/appointments?from=2026-11-01&to=2026-11-30',
      ),
    ).toBe(true);
  });

  it('marks first visits and follow-ups apart', async () => {
    renderWith(<ReportsPage />, signedIn(), [
      '/reports?type=appointments&from=2026-11-01&to=2026-11-30',
    ]);

    const preview = await screen.findByRole('article', { name: 'Appointments report preview' });
    expect(within(preview).getByText('First visit')).toBeInTheDocument();
    expect(within(preview).getByText('Follow-up')).toBeInTheDocument();
  });

  it('groups the summary into cards, each led by its headline figure', async () => {
    const full: ReportDocument = {
      ...document_,
      summary: [
        { label: 'Appointments', value: '90' },
        { label: 'First visits', value: '0' },
        { label: 'Follow-ups', value: '90' },
        { label: 'Visited', value: '69' },
        { label: 'Cancelled', value: '10' },
        { label: 'Not visited', value: '4' },
        { label: 'Booked by the AI receptionist', value: '37' },
        { label: 'Amount charged', value: 'Rs 58,680' },
        { label: 'Paid by cash', value: 'Rs 22,550' },
        { label: 'Paid by UPI', value: 'Rs 28,250' },
        { label: 'Paid by card', value: 'Rs 7,880' },
      ],
    };
    renderWith(<ReportsPage />, signedIn({ 'GET /api/v1/reports/appointments': { body: full } }), [
      '/reports?type=appointments&from=2026-11-01&to=2026-11-30',
    ]);

    const preview = await screen.findByRole('article', { name: 'Appointments report preview' });
    const cards = within(preview).getAllByRole('region');
    expect(cards.map((card) => within(card).getByRole('heading').textContent)).toEqual([
      'Appointments',
      'Outcomes',
      'Payments',
    ]);

    const payments = within(preview).getByRole('region', { name: 'Payments' });
    const figures = within(payments).getAllByRole('definition');
    expect(figures.map((figure) => figure.textContent)).toEqual([
      'Rs 58,680',
      'Rs 22,550',
      'Rs 28,250',
      'Rs 7,880',
    ]);
    expect(
      within(payments)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(['Amount charged', 'Paid by cash', 'Paid by UPI', 'Paid by card']);

    // A status colour never stands alone: the dot sits beside its label.
    const outcomes = within(preview).getByRole('region', { name: 'Outcomes' });
    expect(within(outcomes).getByText('Cancelled')).toBeInTheDocument();
    expect(within(outcomes).getByText('Not visited')).toBeInTheDocument();
  });

  it('shows a long report 25 rows at a time, and 50 when asked', async () => {
    // jsdom does not scroll; turning the page moves the table into view in a real browser.
    Element.prototype.scrollIntoView = vi.fn();
    renderWith(<ReportsPage />, signedIn({ 'GET /api/v1/reports/appointments': { body: long } }), [
      '/reports?type=appointments&from=2026-11-01&to=2026-11-30',
    ]);

    const preview = await screen.findByRole('article', { name: 'Appointments report preview' });
    const pages = within(preview).getByRole('navigation', { name: 'Report pages' });
    expect(bodyRows(preview)).toHaveLength(25);
    expect(within(pages).getByText('Rows 1 to 25 of 60')).toBeInTheDocument();
    expect(within(pages).getByRole('button', { name: 'Previous' })).toBeDisabled();

    await userEvent.click(within(pages).getByRole('button', { name: 'Next' }));
    expect(within(preview).getByText('Test Patient 26')).toBeInTheDocument();
    expect(within(preview).queryByText('Test Patient 25')).not.toBeInTheDocument();

    await userEvent.click(within(pages).getByRole('button', { name: 'Next' }));
    expect(bodyRows(preview)).toHaveLength(10);
    expect(within(pages).getByText('Rows 51 to 60 of 60')).toBeInTheDocument();
    expect(within(pages).getByRole('button', { name: 'Next' })).toBeDisabled();

    await userEvent.click(within(pages).getByRole('button', { name: '50' }));
    expect(within(pages).getByRole('button', { name: '50' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(bodyRows(preview)).toHaveLength(50);
    expect(within(pages).getByText('Page 1 of 2')).toBeInTheDocument();
  });

  it('shows no pages for a report that fits on one', async () => {
    renderWith(<ReportsPage />, signedIn(), [
      '/reports?type=appointments&from=2026-11-01&to=2026-11-30',
    ]);

    const preview = await screen.findByRole('article', { name: 'Appointments report preview' });
    expect(
      within(preview).queryByRole('navigation', { name: 'Report pages' }),
    ).not.toBeInTheDocument();
  });

  it('downloads the whole report whatever page is on screen', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal(
      'URL',
      Object.assign(Object.create(URL) as typeof URL, {
        createObjectURL: vi.fn(() => 'blob:report'),
        revokeObjectURL: vi.fn(),
      }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const stub = signedIn({ 'GET /api/v1/reports/appointments': { body: long } });
    renderWith(<ReportsPage />, stub, ['/reports?type=appointments&from=2026-11-01&to=2026-11-30']);

    const preview = await screen.findByRole('article', { name: 'Appointments report preview' });
    await userEvent.click(within(preview).getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));

    await waitFor(() => {
      expect(click).toHaveBeenCalled();
    });
    // The same request as from page one: the period alone, no page, so the PDF holds every row.
    expect(
      stub.calls.requests.filter((request) => request.path.includes('/pdf')).map((r) => r.path),
    ).toEqual(['/api/v1/reports/appointments/pdf?from=2026-11-01&to=2026-11-30']);
  });

  it('refuses a period that ends before it starts, without asking the server', async () => {
    const stub = signedIn();
    renderWith(<ReportsPage />, stub, ['/reports']);

    await screen.findByRole('article', { name: 'Appointments report preview' });
    const requestCount = stub.calls.requests.filter((request) =>
      request.path.startsWith('/api/v1/reports'),
    ).length;
    // The end's calendar refuses a day before the start, so the start is moved past the end.
    await pickDate(screen.getByLabelText('From'), '2036-01-15');

    expect(
      await screen.findByText('The end date must be on or after the start date.'),
    ).toBeInTheDocument();
    expect(
      stub.calls.requests.filter((request) => request.path.startsWith('/api/v1/reports')),
    ).toHaveLength(requestCount);
    // The report last shown stays, and cannot be downloaded as if it were the period picked.
    expect(
      screen.getByRole('article', { name: 'Appointments report preview' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Download Excel' })).toBeDisabled();
    expect(screen.getByText(/Choose a valid period/)).toBeInTheDocument();
  });

  it('previews this month’s appointments and enables the PDF without clicking Preview', async () => {
    const stub = signedIn();
    const today = clinicToday('Asia/Kolkata');
    renderWith(<ReportsPage />, stub, ['/reports']);

    await screen.findByRole('article', { name: 'Appointments report preview' });
    expect(screen.getByRole('button', { name: 'This month', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
    expect(stub.calls.requests.map((request) => request.path)).toContain(
      `/api/v1/reports/appointments?from=${today.slice(0, 7)}-01&to=${today}`,
    );
  });

  it('downloads the previewed report as a file when the API returns it inline', async () => {
    const createObjectURL = vi.fn(() => 'blob:report');
    const revokeObjectURL = vi.fn();
    // jsdom has no object URLs; a stand-in for the one the download makes and releases.
    vi.stubGlobal(
      'URL',
      Object.assign(Object.create(URL) as typeof URL, { createObjectURL, revokeObjectURL }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const stub = signedIn();
    renderWith(<ReportsPage />, stub, ['/reports?type=appointments&from=2026-11-01&to=2026-11-30']);

    await screen.findByRole('article', { name: 'Appointments report preview' });
    await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));

    await waitFor(() => {
      expect(click).toHaveBeenCalled();
    });
    expect(createObjectURL).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:report');
    expect(await toasts().findByText('Report downloaded')).toHaveTextContent(/^Done:/);
    expect(
      stub.calls.requests.some(
        (request) =>
          request.path === '/api/v1/reports/appointments/pdf?from=2026-11-01&to=2026-11-30',
      ),
    ).toBe(true);
  });

  it('downloads the previewed report as an Excel file', async () => {
    const createObjectURL = vi.fn((blob: Blob) => (blob.type === '' ? '' : 'blob:excel'));
    vi.stubGlobal(
      'URL',
      Object.assign(Object.create(URL) as typeof URL, {
        createObjectURL,
        revokeObjectURL: vi.fn(),
      }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const stub = signedIn();
    renderWith(<ReportsPage />, stub, ['/reports?type=appointments&from=2026-11-01&to=2026-11-30']);

    await screen.findByRole('article', { name: 'Appointments report preview' });
    await userEvent.click(screen.getByRole('button', { name: 'Download Excel' }));

    await waitFor(() => {
      expect(click).toHaveBeenCalled();
    });
    expect(createObjectURL).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    );
    expect(await toasts().findByText('Report downloaded')).toHaveTextContent(/^Done:/);
    // Exactly the period on screen, and the PDF is not asked for.
    expect(
      stub.calls.requests
        .filter((request) => request.path.includes('/xlsx') || request.path.includes('/pdf'))
        .map((request) => request.path),
    ).toEqual(['/api/v1/reports/appointments/xlsx?from=2026-11-01&to=2026-11-30']);
  });

  it('shows why an Excel file could not be made in an error toast', async () => {
    renderWith(
      <ReportsPage />,
      signedIn({
        'GET /api/v1/reports/appointments/xlsx': {
          status: 422,
          body: {
            type: 'about:blank',
            title: 'Unprocessable',
            status: 422,
            detail: 'That period is too long for one Excel file.',
          },
        },
      }),
      ['/reports?type=appointments&from=2026-11-01&to=2026-11-30'],
    );

    await screen.findByRole('article', { name: 'Appointments report preview' });
    await userEvent.click(screen.getByRole('button', { name: 'Download Excel' }));

    expect(
      await toasts().findByText('That period is too long for one Excel file.'),
    ).toHaveTextContent(/^Error:/);
  });

  it('shows why a PDF could not be made in an error toast (2026-12-03)', async () => {
    renderWith(
      <ReportsPage />,
      signedIn({
        'GET /api/v1/reports/appointments/pdf': {
          status: 422,
          body: {
            type: 'about:blank',
            title: 'Unprocessable',
            status: 422,
            detail: 'That period is too long for one PDF.',
          },
        },
      }),
      ['/reports?type=appointments&from=2026-11-01&to=2026-11-30'],
    );

    await screen.findByRole('article', { name: 'Appointments report preview' });
    await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));

    expect(await toasts().findByText('That period is too long for one PDF.')).toHaveTextContent(
      /^Error:/,
    );
  });

  it('opens the link when the API stores reports and returns one', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderWith(
      <ReportsPage />,
      signedIn({
        'GET /api/v1/reports/appointments/pdf': {
          body: {
            delivery: 'url',
            fileName: 'appointments-report.pdf',
            url: 'https://storage.test/report.pdf?signature=stub',
            expiresInSeconds: 300,
          },
        },
      }),
      ['/reports?type=appointments&from=2026-11-01&to=2026-11-30'],
    );

    await screen.findByRole('article', { name: 'Appointments report preview' });
    await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));

    await waitFor(() => {
      expect(open).toHaveBeenCalledWith(
        'https://storage.test/report.pdf?signature=stub',
        '_blank',
        'noopener,noreferrer',
      );
    });
  });

  it('shows a picked date’s period at once, and downloads that period', async () => {
    const stub = signedIn();
    renderWith(<ReportsPage />, stub, ['/reports?type=appointments&from=2026-11-01&to=2026-11-30']);

    await screen.findByRole('article', { name: 'Appointments report preview' });
    await setRange('2026-11-01', '2026-11-15');

    await waitFor(() => {
      expect(
        stub.calls.requests.some(
          (request) =>
            request.path === '/api/v1/reports/appointments?from=2026-11-01&to=2026-11-15',
        ),
      ).toBe(true);
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
    });
    // The explanatory lines were removed on the clinic's request (2026-12-16).
    expect(screen.queryByText(/exactly the report previewed/)).not.toBeInTheDocument();
    expect(screen.queryByText(/in the period/)).not.toBeInTheDocument();
  });

  it('previews a quick period as soon as it is chosen, and shows it as chosen', async () => {
    /**
     * A FIXED DAY, mid-month, when no two quick periods are the same days. Only `Date` is faked,
     * so the timers user-event and the queries wait on still run.
     */
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-18T06:30:00.000Z'));
    onTestFinished(() => {
      vi.useRealTimers();
    });

    const stub = signedIn();
    renderWith(<ReportsPage />, stub, ['/reports']);

    const lastWeek = await screen.findByRole('button', { name: 'Last 7 days' });
    expect(lastWeek).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(lastWeek);

    await screen.findByRole('article', { name: 'Appointments report preview' });
    expect(lastWeek).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Last 30 days' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    const asked = stub.calls.requests
      .map((request) =>
        /^\/api\/v1\/reports\/appointments\?from=([\d-]+)&to=([\d-]+)$/.exec(request.path),
      )
      .findLast((match) => match !== null);
    expect(asked).toBeDefined();
    expect(screen.getByLabelText('From')).toHaveTextContent(formatShortDay(asked?.[1] ?? ''));
    expect(screen.getByLabelText('To')).toHaveTextContent(formatShortDay(asked?.[2] ?? ''));
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
  });

  it('drops the chosen mark when a date is typed that matches no quick period', async () => {
    renderWith(<ReportsPage />, signedIn(), ['/reports']);

    await userEvent.click(await screen.findByRole('button', { name: 'Today' }));
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');
    await setRange('2020-01-01', '2020-01-31');

    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'false');
  });

  it.each([
    // The day, and the period that is the same days as "This month" on it.
    ['2026-12-30T06:30:00.000Z', 'Last 30 days'],
    ['2026-12-07T06:30:00.000Z', 'Last 7 days'],
    ['2026-12-01T06:30:00.000Z', 'Today'],
  ])('lights one quick period when two are the same days (%s)', async (now, twin) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(now));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    renderWith(<ReportsPage />, signedIn(), ['/reports']);

    const periods = await screen.findByRole('group', { name: 'Quick periods' });
    const lit = () =>
      within(periods)
        .getAllByRole('button', { pressed: true })
        .map((button) => button.textContent);

    // It opens on this month, and then whichever of the two was clicked is the one lit.
    expect(lit()).toEqual(['This month']);
    await userEvent.click(within(periods).getByRole('button', { name: twin }));
    expect(lit()).toEqual([twin]);
    await userEvent.click(within(periods).getByRole('button', { name: 'This month' }));
    expect(lit()).toEqual(['This month']);
  });

  it('asks for who booked, in the preview and in the file, and drops it for other reports', async () => {
    const stub = signedIn({
      'GET /api/v1/reports/calls': {
        body: { ...document_, type: 'calls', title: 'Call logs report' },
      },
    });
    renderWith(<ReportsPage />, stub, ['/reports?type=appointments&from=2026-11-01&to=2026-11-30']);
    const asked = () => stub.calls.requests.map((request) => request.path).at(-1);
    const period = 'from=2026-11-01&to=2026-11-30';

    await screen.findByRole('article', { name: 'Appointments report preview' });
    const bookedBy = () => screen.getByRole('combobox', { name: 'Booked by' });
    expect(bookedBy()).toHaveTextContent('Everyone');

    await chooseOption(bookedBy(), 'AI receptionist');
    await waitFor(() => {
      expect(asked()).toBe(`/api/v1/reports/appointments?${period}&bookedBy=VOICE_AGENT`);
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() => {
      expect(asked()).toBe(`/api/v1/reports/appointments/pdf?${period}&bookedBy=VOICE_AGENT`);
    });

    // Nobody "books" a call, so the filter goes, and the choice is there on the way back.
    await userEvent.click(screen.getByRole('radio', { name: 'Call logs' }));
    await screen.findByRole('article', { name: 'Call logs report preview' });
    expect(asked()).toBe(`/api/v1/reports/calls?${period}`);
    expect(screen.queryByRole('combobox', { name: 'Booked by' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: 'Appointments' }));
    await waitFor(() => {
      expect(asked()).toBe(`/api/v1/reports/appointments?${period}&bookedBy=VOICE_AGENT`);
    });
    await chooseOption(bookedBy(), 'Everyone');
    await waitFor(() => {
      expect(asked()).toBe(`/api/v1/reports/appointments?${period}`);
    });
  });

  it('opens a shared link with its filter in place', async () => {
    const stub = signedIn();
    renderWith(<ReportsPage />, stub, [
      '/reports?type=appointments&from=2026-11-01&to=2026-11-30&bookedBy=DASHBOARD',
    ]);

    expect(await screen.findByRole('combobox', { name: 'Booked by' })).toHaveTextContent(
      'Clinic desk',
    );
    expect(stub.calls.requests.map((request) => request.path)).toContain(
      '/api/v1/reports/appointments?from=2026-11-01&to=2026-11-30&bookedBy=DASHBOARD',
    );
  });

  it('switches the report at once when another is chosen', async () => {
    const stub = signedIn({
      'GET /api/v1/reports/calls': {
        body: { ...document_, type: 'calls', title: 'Call logs report' },
      },
    });
    renderWith(<ReportsPage />, stub, ['/reports?type=appointments&from=2026-11-01&to=2026-11-30']);

    await screen.findByRole('article', { name: 'Appointments report preview' });
    await userEvent.click(screen.getByRole('radio', { name: 'Call logs' }));

    expect(
      await screen.findByRole('article', { name: 'Call logs report preview' }),
    ).toBeInTheDocument();
    expect(
      stub.calls.requests.some(
        (request) => request.path === '/api/v1/reports/calls?from=2026-11-01&to=2026-11-30',
      ),
    ).toBe(true);
  });

  it('names each caller and tags them Patient or New caller, as Call History does', async () => {
    renderWith(
      <ReportsPage />,
      signedIn({
        'GET /api/v1/reports/calls': {
          body: {
            ...document_,
            type: 'calls',
            title: 'Call logs report',
            columns: [
              { key: 'contact', label: 'Patient / contact', width: 2 },
              { key: 'caller', label: 'Caller', width: 1 },
            ],
            rows: [
              { contact: 'Test Patient One', caller: 'Patient' },
              { contact: 'Test Spoken (name given on the call)', caller: 'New caller' },
            ],
          },
        },
      }),
      ['/reports?type=calls&from=2026-11-01&to=2026-11-30'],
    );

    const preview = await screen.findByRole('article', { name: 'Call logs report preview' });
    const [, patientRow, newRow] = within(preview).getAllByRole('row');
    expect(patientRow).toHaveTextContent('Test Patient One');
    expect(within(patientRow as HTMLElement).getByText('Patient')).toHaveClass('text-accent');
    expect(newRow).toHaveTextContent('Test Spoken (name given on the call)');
    expect(within(newRow as HTMLElement).getByText('New caller')).toHaveClass('text-warning');
  });

  it('says plainly when the period has nothing in it', async () => {
    renderWith(
      <ReportsPage />,
      signedIn({
        'GET /api/v1/reports/appointments': { body: { ...document_, rows: [], rowCount: 0 } },
      }),
      ['/reports?type=appointments&from=2026-11-01&to=2026-11-30'],
    );

    expect(await screen.findByText(/Nothing in this period/)).toBeInTheDocument();
  });

  it('shows the API’s refusal with a way to try again', async () => {
    renderWith(
      <ReportsPage />,
      signedIn({
        'GET /api/v1/reports/appointments': {
          status: 403,
          body: {
            type: 'about:blank',
            title: 'Forbidden',
            status: 403,
            detail: 'You do not have permission.',
          },
        },
      }),
      ['/reports?type=appointments&from=2026-11-01&to=2026-11-30'],
    );

    expect(await screen.findByText('You do not have permission.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

/**
 * The appointments report's last column opens each row's appointment over the report, by
 * its id: the same drawer the patient timeline opens.
 */
describe('opening an appointment from the report', () => {
  const OTHER_ID = '0199ff00-0000-7000-8000-000000010999';
  const linked: ReportDocument = {
    ...document_,
    columns: [
      { key: 'date', label: 'Date', width: 1 },
      { key: 'time', label: 'Time', width: 1 },
      { key: 'patient', label: 'Patient', width: 2 },
      { key: 'open', label: 'Open', width: 0.7 },
    ],
    rows: [
      { date: '02 Nov 2026', time: '9:00 am', patient: 'Test Patient One', open: 'View' },
      { date: '16 Nov 2026', time: '10:30 am', patient: 'Test Patient One', open: 'View' },
    ],
    rowIds: [APPOINTMENT_ID, OTHER_ID],
  };
  const at = '/reports?type=appointments&from=2026-11-01&to=2026-11-30';

  it('opens the row’s appointment over the report, and closing it leaves the report as it was', async () => {
    const stub = signedIn({ 'GET /api/v1/reports/appointments': { body: linked } });
    renderWith(<ReportsPage />, stub, [at]);

    const preview = await screen.findByRole('article', { name: 'Appointments report preview' });
    // Named by the day and time, never the patient.
    await userEvent.click(
      within(preview).getByRole('button', { name: 'View appointment, 02 Nov 2026 9:00 am' }),
    );

    const dialog = await screen.findByRole('dialog', { name: 'Test Patient One' });
    expect(
      stub.calls.requests.some(
        (request) => request.path === `/api/v1/appointments/${APPOINTMENT_ID}`,
      ),
    ).toBe(true);

    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(dialog).not.toBeInTheDocument();
    });
    expect(
      screen.getByRole('article', { name: 'Appointments report preview' }),
    ).toBeInTheDocument();
    // The report was not asked for again: closing the drawer is not a new report.
    expect(
      stub.calls.requests.filter((request) => request.path.startsWith('/api/v1/reports/')),
    ).toHaveLength(1);
  });

  it('opens the row it is on, on a later page too', async () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      date: '02 Nov 2026',
      time: `${String(index + 1)}:00`,
      patient: `Test Patient ${String(index + 1)}`,
      open: 'View',
    }));
    const ids = rows.map((_, index) => (index === 26 ? APPOINTMENT_ID : `other-${String(index)}`));
    const stub = signedIn({
      'GET /api/v1/reports/appointments': {
        body: { ...linked, rows, rowIds: ids, rowCount: rows.length },
      },
    });
    renderWith(<ReportsPage />, stub, [at]);

    const preview = await screen.findByRole('article', { name: 'Appointments report preview' });
    await userEvent.click(within(preview).getByRole('button', { name: 'Next' }));
    // The 27th row is the second on page two.
    await userEvent.click(
      within(preview).getByRole('button', { name: 'View appointment, 02 Nov 2026 27:00' }),
    );

    expect(await screen.findByRole('dialog', { name: 'Test Patient One' })).toBeInTheDocument();
  });

  /**
   * The layout of 2026-12-08: related values share a cell, and the rows sit under each doctor.
   * The API orders the rows and counts the groups; the screen only draws them.
   */
  describe('grouped by doctor, two values a cell', () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      date: '02 Nov 2026',
      time: `${String(index + 1)}:00`,
      patient: `Test Patient ${String(index + 1)}`,
      phone: '+91 90000 00000',
      open: 'View',
    }));
    const grouped: ReportDocument = {
      ...linked,
      columns: [
        { key: 'date', label: 'Appointment', width: 1.3, secondary: 'time' },
        { key: 'patient', label: 'Patient', width: 2, secondary: 'phone' },
        { key: 'open', label: 'Action', width: 0.8 },
      ],
      rows,
      rowIds: rows.map((_, index) => (index === 26 ? APPOINTMENT_ID : `other-${String(index)}`)),
      groups: [
        { label: 'Dr Alpha', detail: '27 appointments', rowCount: 27 },
        { label: 'Dr Beta', detail: '3 appointments', rowCount: 3 },
      ],
      rowCount: rows.length,
    };
    const heading = (preview: HTMLElement, label: string): HTMLElement | null =>
      within(preview).queryByText(label)?.closest('th') ?? null;

    it('shows the second value under the first, in the same cell', async () => {
      renderWith(
        <ReportsPage />,
        signedIn({ 'GET /api/v1/reports/appointments': { body: grouped } }),
        [at],
      );

      const preview = await screen.findByRole('article', { name: 'Appointments report preview' });
      const first = within(preview).getAllByRole('row')[2];
      expect(first).toBeDefined();
      const cells = within(first as HTMLElement).getAllByRole('cell');
      expect(cells[0]).toHaveTextContent('02 Nov 20261:00');
      expect(cells[1]).toHaveTextContent('Test Patient 1+91 90000 00000');
      // No column for the second values: the header is the three columns alone.
      expect(
        within(preview)
          .getAllByRole('columnheader')
          .map((th) => th.textContent),
      ).toEqual(['Appointment', 'Patient', 'Action']);
    });

    it('heads each doctor’s rows, and says a group carries on from the page before', async () => {
      renderWith(
        <ReportsPage />,
        signedIn({ 'GET /api/v1/reports/appointments': { body: grouped } }),
        [at],
      );

      const preview = await screen.findByRole('article', { name: 'Appointments report preview' });
      expect(heading(preview, 'Dr Alpha')).toHaveTextContent('Dr Alpha27 appointments');
      expect(heading(preview, 'Dr Beta')).toBeNull();

      await userEvent.click(within(preview).getByRole('button', { name: 'Next' }));

      expect(heading(preview, 'Dr Alpha')).toHaveTextContent('Dr Alpha27 appointments, continued');
      expect(heading(preview, 'Dr Beta')).toHaveTextContent('Dr Beta3 appointments');
      // The rows keep the report's order across the groups: the 27th row still opens its own.
      await userEvent.click(
        within(preview).getByRole('button', { name: 'View appointment, 02 Nov 2026 27:00' }),
      );
      expect(await screen.findByRole('dialog', { name: 'Test Patient One' })).toBeInTheDocument();
    });
  });

  it('offers no way in on a report without appointment ids', async () => {
    renderWith(<ReportsPage />, signedIn(), [at]);

    const preview = await screen.findByRole('article', { name: 'Appointments report preview' });
    expect(within(preview).queryByRole('button', { name: /View appointment/ })).toBeNull();
  });
});
