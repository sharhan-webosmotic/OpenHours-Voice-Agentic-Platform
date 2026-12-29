import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@clinicai/api-client';
import type { ClinicDetailView, OrganisationPage } from '@clinicai/api-client';
import { renderWith, stubClient, user } from '../../test-support/harness';
import { AppRoutes } from '../../app/routes';

/**
 * The clinic screens: list, create and edit.
 *
 * THE API MODULE IS MOCKED, not the network. What these tests assert is how the interface
 * behaves given an answer from the server: which state appears, what the form sends, what a
 * refusal looks like. Modelling HTTP to produce those answers would put a layer between the
 * test and the thing being checked, and the client's own suite already covers the transport.
 *
 * The tests render the whole route tree rather than a page in isolation, so the permission
 * guards and the lazy chunks are exercised too: a page that renders correctly but is
 * unreachable, or reachable by a role that should not have it, is the defect worth catching.
 */

const list = vi.fn();
const get = vi.fn();
const create = vi.fn();
const update = vi.fn();
const saveProfile = vi.fn();
const saveHours = vi.fn();
const saveTelephony = vi.fn();
const saveFaqs = vi.fn();
const saveBookingPolicy = vi.fn();
const saveAgentProfile = vi.fn();
const saveSarvamMapping = vi.fn();
const createService = vi.fn();
const updateService = vi.fn();
const createDoctor = vi.fn();
const updateDoctor = vi.fn();
const previewPrompt = vi.fn();
const createOwner = vi.fn();
const weeklyReport = vi.fn();
const saveWeeklyReport = vi.fn();
const sendWeeklyReportTest = vi.fn();

vi.mock('../../lib/clinicsApi', () => ({
  clinicsApi: {
    list: (...args: unknown[]) => list(...args) as Promise<OrganisationPage>,
    get: (...args: unknown[]) => get(...args) as Promise<ClinicDetailView>,
    create: (...args: unknown[]) => create(...args) as Promise<unknown>,
    update: (...args: unknown[]) => update(...args) as Promise<void>,
    saveProfile: (...args: unknown[]) => saveProfile(...args) as Promise<void>,
    saveHours: (...args: unknown[]) => saveHours(...args) as Promise<void>,
    saveBookingPolicy: (...args: unknown[]) => saveBookingPolicy(...args) as Promise<void>,
    saveAgentProfile: (...args: unknown[]) => saveAgentProfile(...args) as Promise<void>,
    saveTelephony: (...args: unknown[]) => saveTelephony(...args) as Promise<void>,
    saveFaqs: (...args: unknown[]) => saveFaqs(...args) as Promise<void>,
    saveSarvamMapping: (...args: unknown[]) => saveSarvamMapping(...args) as Promise<unknown>,
    createService: (...args: unknown[]) => createService(...args) as Promise<unknown>,
    updateService: (...args: unknown[]) => updateService(...args) as Promise<void>,
    createDoctor: (...args: unknown[]) => createDoctor(...args) as Promise<unknown>,
    updateDoctor: (...args: unknown[]) => updateDoctor(...args) as Promise<void>,
    previewPrompt: (...args: unknown[]) => previewPrompt(...args) as Promise<unknown>,
    createOwner: (...args: unknown[]) => createOwner(...args) as Promise<unknown>,
    weeklyReport: (...args: unknown[]) => weeklyReport(...args) as Promise<unknown>,
    saveWeeklyReport: (...args: unknown[]) => saveWeeklyReport(...args) as Promise<void>,
    sendWeeklyReportTest: (...args: unknown[]) => sendWeeklyReportTest(...args) as Promise<unknown>,
  },
}));

const CLINIC_ID = '0193f0a0-0000-7000-8000-000000000001';

const summary = (overrides: Record<string, unknown> = {}) => ({
  id: CLINIC_ID,
  name: 'Sunrise Dental',
  timezone: 'Asia/Kolkata',
  status: 'ACTIVE' as const,
  clinicPhone: '+919876543210',
  createdAt: '2026-10-01T00:00:00.000Z',
  ...overrides,
});

/** A clinic with nothing collected beyond what creation sets: the common starting state. */
const detail = (overrides: Partial<ClinicDetailView> = {}): ClinicDetailView => ({
  organisation: {
    ...summary(),
    openingHoursCollectedAt: null,
    recordingRetentionDays: 90,
  },
  profile: {
    legalName: null,
    contactEmail: null,
    contactPhone: '+919876543210',
    website: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    country: 'IN',
    mapUrl: null,
  },
  hours: [
    { weekday: 'MONDAY', segments: [] },
    { weekday: 'TUESDAY', segments: [] },
    { weekday: 'WEDNESDAY', segments: [] },
    { weekday: 'THURSDAY', segments: [] },
    { weekday: 'FRIDAY', segments: [] },
    { weekday: 'SATURDAY', segments: [] },
    { weekday: 'SUNDAY', segments: [] },
  ],
  bookingPolicy: {
    slotGranularityMinutes: null,
    minimumNoticeMinutes: null,
    maximumAdvanceDays: null,
    cancellationWindowHours: null,
    acceptsNewPatients: null,
    defaultBufferMinutes: null,
    maxPerSlot: null,
    noShowPolicy: null,
  },
  agentProfile: {
    greeting: null,
    languages: [],
    tone: null,
    fullyBookedResponse: null,
    escalationRules: null,
    neverPromise: [],
  },
  telephony: {
    recordingConsentMode: null,
    consentAnnouncement: null,
    consentConfirmed: false,
    consentConfirmedAt: null,
    consentConfirmedByName: null,
  },
  faqs: [],
  services: [],
  doctors: [],
  sarvamMapping: {
    sarvamAppId: null,
    sarvamAppVersion: null,
    sarvamDeploymentId: null,
    sarvamConnectionId: null,
    agentPhone: null,
    promptVersion: 'v0-placeholder',
    toolSecretSet: false,
    toolSecretSetAt: null,
    webhookSecretSet: false,
    webhookSecretSetAt: null,
  },
  // The console's shape: an agent row and nothing in it, which the server calls not configured.
  voiceAgent: {
    state: 'NOT_CONFIGURED',
    missing: ['SARVAM_APP', 'SARVAM_DEPLOYMENT', 'AGENT_NUMBER', 'TOOL_SECRET', 'WEBHOOK_SECRET'],
  },
  // No phone forwards calls yet.
  aiHours: [],
  readiness: {
    ready: false,
    satisfiedCount: 3,
    totalCount: 21,
    incompleteSections: ['hours', 'services', 'doctors', 'sarvamMapping'],
    missing: [
      { key: 'hours.collected', section: 'hours', label: 'Opening hours asked about' },
      { key: 'services.atLeastOne', section: 'services', label: 'At least one active service' },
      { key: 'doctors.atLeastOne', section: 'doctors', label: 'At least one active doctor' },
      {
        key: 'sarvamMapping.toolSecret',
        section: 'sarvamMapping',
        label: 'Per-clinic tool secret generated',
      },
    ],
  },
  ...overrides,
});

const asSuperAdmin = () => stubClient({ user: user('SUPER_ADMIN'), bootSucceeds: true });
const asInternalAdmin = () => stubClient({ user: user('INTERNAL_ADMIN'), bootSucceeds: true });

beforeEach(() => {
  vi.clearAllMocks();
  list.mockResolvedValue({ items: [summary()], nextCursor: null });
  get.mockResolvedValue(detail());
});

describe('the clinic list', () => {
  it('shows each clinic with its status, number and created date', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics']);

    const row = await screen.findByRole('row', { name: /Sunrise Dental/ });

    expect(within(row).getByText('active')).toBeInTheDocument();
    expect(within(row).getByText('+919876543210')).toBeInTheDocument();
  });

  it('says so, and offers the next step, when there are no clinics at all', async () => {
    list.mockResolvedValue({ items: [], nextCursor: null });

    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics']);

    expect(await screen.findByText('No clinics yet')).toBeInTheDocument();
    // An empty state that names the next action, rather than one that reads as a fault.
    expect(screen.getByRole('button', { name: 'Add the first clinic' })).toBeInTheDocument();
  });

  it('distinguishes an empty search from an empty platform', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics']);
    await screen.findByRole('row', { name: /Sunrise Dental/ });

    list.mockResolvedValue({ items: [], nextCursor: null });
    await userEvent.type(screen.getByLabelText('Search'), 'nothing matches this');

    // The two need different next actions, so they must not share one message.
    expect(await screen.findByText('Nothing matched that search')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear the search' })).toBeInTheDocument();
  });

  it('searches, and sends the term to the server rather than filtering locally', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics']);
    await screen.findByRole('row', { name: /Sunrise Dental/ });

    await userEvent.type(screen.getByLabelText('Search'), 'sunrise');

    // Debounced, so this is awaited rather than asserted immediately.
    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(expect.objectContaining({ q: 'sunrise' }));
    });
  });

  it('pages forward with the cursor the server returned', async () => {
    list.mockResolvedValue({ items: [summary()], nextCursor: 'cursor-2' });

    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics']);
    await screen.findByRole('row', { name: /Sunrise Dental/ });

    await userEvent.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(expect.objectContaining({ cursor: 'cursor-2' }));
    });

    /**
     * Previous is only available once there is somewhere to go back to.
     *
     * Awaited rather than asserted immediately, because the pager disables both buttons
     * while a page is in flight, and the `waitFor` above settles when the request was SENT.
     * Under the query client this used to replace, the fetch had resolved by then; RTK Query
     * keeps `isFetching` true for a tick longer. The property under test is the same.
     */
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled();
    });
  });

  it('offers a retry when the list fails', async () => {
    list.mockRejectedValue(new Error('the network went away'));

    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics']);

    expect(await screen.findByText(/the network went away/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('offers the add control to both platform roles, which the matrix grants', async () => {
    /**
     * Both of them, and this test exists because the first version of it asserted the
     * opposite. The matrix gives `organisations` rwd to SUPER_ADMIN and rw to
     * INTERNAL_ADMIN, so creating a clinic is open to both, and no role that reaches this
     * console is denied it. Asserting a denial here would have been asserting a cell that
     * does not exist.
     */
    renderWith(<AppRoutes />, asInternalAdmin(), ['/clinics']);
    await screen.findByRole('row', { name: /Sunrise Dental/ });

    expect(screen.getByRole('link', { name: 'Add clinic' })).toBeInTheDocument();
  });
});

describe('creating a clinic', () => {
  it('sends the three fields and goes to the clinic it created', async () => {
    create.mockResolvedValue({ organisationId: CLINIC_ID, name: 'Sunrise Dental' });

    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics/new']);

    await userEvent.type(await screen.findByLabelText('Clinic name'), 'Sunrise Dental');
    await userEvent.clear(screen.getByLabelText('Time zone'));
    await userEvent.type(screen.getByLabelText('Time zone'), 'Asia/Kolkata');
    await userEvent.type(screen.getByLabelText('Clinic phone number'), '98765 43210');

    await userEvent.click(screen.getByRole('button', { name: 'Create clinic' }));

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        name: 'Sunrise Dental',
        timezone: 'Asia/Kolkata',
        // Normalised by the shared schema before it is sent, not left to the server.
        clinicPhone: '+919876543210',
      });
    });

    // Lands on the clinic, which is where the configuration work continues.
    expect(await screen.findByRole('heading', { name: 'Sunrise Dental' })).toBeInTheDocument();
  });

  it('refuses an unusable phone number and a bad time zone without calling the server', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics/new']);

    await userEvent.type(await screen.findByLabelText('Clinic name'), 'Sunrise Dental');
    await userEvent.clear(screen.getByLabelText('Time zone'));
    // `IST` is accepted by Intl and resolves to a zone with no daylight rules, which is
    // exactly why the schema refuses it.
    await userEvent.type(screen.getByLabelText('Time zone'), 'IST');
    await userEvent.type(screen.getByLabelText('Clinic phone number'), '12345');

    await userEvent.click(screen.getByRole('button', { name: 'Create clinic' }));

    expect(await screen.findByText(/IANA time zone name/)).toBeInTheDocument();
    expect(screen.getByText(/usable phone number/)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('shows the conflict when a clinic with that name already exists', async () => {
    create.mockRejectedValue(
      new ApiError({
        type: 'https://clinicai.health/problems/conflict',
        title: 'Conflict',
        status: 409,
        detail:
          'A clinic with that name already exists. Search for it in the clinic list, or choose a different name.',
      }),
    );

    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics/new']);

    await userEvent.type(await screen.findByLabelText('Clinic name'), 'Sunrise Dental');
    await userEvent.type(screen.getByLabelText('Clinic phone number'), '9876543210');
    await userEvent.click(screen.getByRole('button', { name: 'Create clinic' }));

    expect(await screen.findByText(/already exists/)).toBeInTheDocument();
  });

  it('puts a server field error on the field it belongs to', async () => {
    create.mockRejectedValue(
      new ApiError({
        type: 'https://clinicai.health/problems/validation-failed',
        title: 'Validation Failed',
        status: 400,
        detail: 'The request is invalid.',
        errors: [{ field: 'body.name', message: 'That name is reserved.' }],
      }),
    );

    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics/new']);

    await userEvent.type(await screen.findByLabelText('Clinic name'), 'Sunrise Dental');
    await userEvent.type(screen.getByLabelText('Clinic phone number'), '9876543210');
    await userEvent.click(screen.getByRole('button', { name: 'Create clinic' }));

    // The `body.` prefix is stripped so the error lands on the form's own field rather
    // than being shown as an unattributed message.
    expect(await screen.findByText('That name is reserved.')).toBeInTheDocument();
  });

  it('is unreachable by a clinic role, which belongs in the other application', async () => {
    /**
     * No clinic role reaches any page in this console: `permits` requires a platform role
     * as well as the matrix cell (D-010). A CLINIC_OWNER has `organisations` read in the
     * matrix, which means their OWN clinic, and that is not access to the platform-wide
     * screens this console shows.
     */
    renderWith(<AppRoutes />, stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true }), [
      '/clinics/new',
    ]);

    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument();
  });
});

describe('the clinic detail page', () => {
  it('shows every section and what is still missing before go-live', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);

    expect(await screen.findByRole('heading', { name: 'Sunrise Dental' })).toBeInTheDocument();

    for (const section of [
      'Clinic',
      'Identity and address',
      'Opening hours',
      'Services',
      'Doctors',
      'Booking policy',
      'Agent behaviour',
      'Frequently asked answers',
      'Recording and consent',
      'Sarvam mapping',
    ]) {
      expect(screen.getByRole('heading', { name: section })).toBeInTheDocument();
    }

    expect(screen.getByText('Not ready')).toBeInTheDocument();
    expect(screen.getByText('3 of 21')).toBeInTheDocument();
    // Each gap is named in the clinic's language and links to the form that closes it.
    expect(screen.getByRole('link', { name: 'At least one active service' })).toHaveAttribute(
      'href',
      '#services',
    );
  });

  it('saves a section and reports it', async () => {
    saveProfile.mockResolvedValue(undefined);

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Identity and address' });

    await userEvent.type(screen.getByLabelText('Address line 1'), '12 MG Road');
    await userEvent.type(screen.getByLabelText('City'), 'Bengaluru');
    await userEvent.click(screen.getByRole('button', { name: /Save identity and address/i }));

    await waitFor(() => {
      expect(saveProfile).toHaveBeenCalledWith(
        CLINIC_ID,
        expect.objectContaining({ addressLine1: '12 MG Road', city: 'Bengaluru' }),
      );
    });

    expect(await screen.findByText('Profile saved.')).toBeInTheDocument();
  });

  it('normalises a phone number in a section before sending it', async () => {
    saveProfile.mockResolvedValue(undefined);

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Identity and address' });

    const phone = screen.getByLabelText('Contact phone');
    await userEvent.clear(phone);
    await userEvent.type(phone, '098765 43211');
    await userEvent.click(screen.getByRole('button', { name: /Save identity and address/i }));

    await waitFor(() => {
      // The trunk zero is dialling notation, not part of the number.
      expect(saveProfile).toHaveBeenCalledWith(
        CLINIC_ID,
        expect.objectContaining({ contactPhone: '+919876543211' }),
      );
    });
  });

  it('refuses an invalid section without calling the server', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Identity and address' });

    await userEvent.type(screen.getByLabelText('Map link'), 'http://maps.example/clinic');
    await userEvent.click(screen.getByRole('button', { name: /Save identity and address/i }));

    expect(await screen.findByText(/must be an https:\/\/ URL/)).toBeInTheDocument();
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it('says the opening hours have never been collected, which is not the same as closed', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);

    expect(await screen.findByText(/never been saved/)).toBeInTheDocument();
  });

  it('sends all seven weekdays, including the closed ones, when hours are saved', async () => {
    saveHours.mockResolvedValue(undefined);

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Opening hours' });

    // Open Monday, leave the rest closed. Each checkbox names its day, so this is
    // unambiguous: seven controls all called "Closed" would be as unusable for a screen
    // reader as they were for this query.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Monday closed' }));

    await userEvent.click(screen.getByRole('button', { name: /Save opening hours/i }));

    await waitFor(() => {
      expect(saveHours).toHaveBeenCalled();
    });

    const payload = saveHours.mock.calls[0]?.[1] as { days: readonly { weekday: string }[] };

    // All seven, so a weekly off is a stated answer rather than an absent one.
    expect(payload.days).toHaveLength(7);
    expect(payload.days.map((day) => day.weekday)).toEqual([
      'MONDAY',
      'TUESDAY',
      'WEDNESDAY',
      'THURSDAY',
      'FRIDAY',
      'SATURDAY',
      'SUNDAY',
    ]);
  });

  it('adding a break produces a schedule that saves, rather than one the schema refuses', async () => {
    saveHours.mockResolvedValue(undefined);

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Opening hours' });

    /**
     * THIS IS A REGRESSION TEST FOR A DEFECT A BROWSER FOUND AND JSDOM DID NOT.
     *
     * "Add a break" used to append 17:00-20:00 after the default 09:00-17:00. Those two
     * touch, the schema refuses touching segments as one opening written as two, and so the
     * primary way to add a break failed on its first click. It now splits the opening
     * instead, which is both valid and what the button means.
     */
    await userEvent.click(screen.getByRole('checkbox', { name: 'Monday closed' }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Add a break' })[0]!);
    await userEvent.click(screen.getByRole('button', { name: /Save opening hours/i }));

    await waitFor(() => {
      expect(saveHours).toHaveBeenCalled();
    });

    // Saved, not refused. The assertion that matters is the absence of the schema's message.
    expect(screen.queryByText(/must not overlap or touch/)).not.toBeInTheDocument();
    expect(await screen.findByText('Opening hours saved.')).toBeInTheDocument();

    const payload = saveHours.mock.calls[0]?.[1] as {
      days: readonly {
        weekday: string;
        segments: readonly { opensAtMinute: number; closesAtMinute: number }[];
      }[];
    };
    const monday = payload.days.find((day) => day.weekday === 'MONDAY');

    // Two openings with a real gap between them, which is what a break is.
    expect(monday?.segments).toHaveLength(2);
    const [morning, afternoon] = monday?.segments ?? [];
    expect(afternoon!.opensAtMinute).toBeGreaterThan(morning!.closesAtMinute);
  });

  it('leaves an unanswered question unanswered, rather than storing it as "no"', async () => {
    saveBookingPolicy.mockResolvedValue(undefined);

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Booking policy' });

    /**
     * REGRESSION TEST FOR A DEFECT THE RENDERED PROMPT EXPOSED.
     *
     * "Accepting new patients" is tri-state: not asked, yes, no. React Hook Form hands the
     * STORED value to `setValueAs` when a control has never been touched, so an uncollected
     * `null` fell past the empty-string test and `null === 'true'` produced `false`. The
     * clinic was stored as NOT accepting new patients, and the prompt then instructed the
     * agent to tell callers so. Nobody had answered the question.
     */
    await userEvent.type(screen.getByLabelText('Slot length, in minutes'), '15');
    await userEvent.click(screen.getByRole('button', { name: /Save booking policy/i }));

    await waitFor(() => {
      expect(saveBookingPolicy).toHaveBeenCalled();
    });

    const payload = saveBookingPolicy.mock.calls[0]?.[1] as { acceptsNewPatients: unknown };

    // Null, not false. The difference is what the agent says to a patient.
    expect(payload.acceptsNewPatients).toBeNull();
  });

  it('still records a deliberate "no" as a real answer', async () => {
    saveBookingPolicy.mockResolvedValue(undefined);

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Booking policy' });

    // The other half of the fix: choosing "No" must still mean no.
    await userEvent.selectOptions(screen.getByLabelText('Accepting new patients'), 'false');
    await userEvent.click(screen.getByRole('button', { name: /Save booking policy/i }));

    await waitFor(() => {
      expect(saveBookingPolicy).toHaveBeenCalled();
    });

    const payload = saveBookingPolicy.mock.calls[0]?.[1] as { acceptsNewPatients: unknown };
    expect(payload.acceptsNewPatients).toBe(false);
  });

  it('shows a not-found message rather than an empty page for a clinic it cannot reach', async () => {
    get.mockRejectedValue(
      new ApiError({
        type: 'https://clinicai.health/problems/not-found',
        title: 'Not Found',
        status: 404,
        detail: 'That clinic was not found.',
      }),
    );

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);

    expect(await screen.findByText('That clinic was not found.')).toBeInTheDocument();
    // No retry on a 404: the answer will not change, and a retry button invites a user to
    // keep pressing it.
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the clinic list' })).toBeInTheDocument();
  });
});

describe('what an internal admin may change', () => {
  it('can edit clinic settings and cannot edit services or doctors', async () => {
    renderWith(<AppRoutes />, asInternalAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Sunrise Dental' });

    // `clinic_settings` is rw for INTERNAL_ADMIN, so the settings sections save.
    expect(screen.getByRole('button', { name: /Save identity and address/i })).toBeInTheDocument();

    /**
     * `doctors_services_hours` is read-only for INTERNAL_ADMIN in the matrix, and the brief
     * accepted that for the pilot rather than widening the cell. So the section is readable
     * and says plainly that this role cannot change it, instead of showing a form whose
     * submit the API would refuse.
     */
    expect(screen.queryByRole('button', { name: 'Add service' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add doctor' })).not.toBeInTheDocument();
    expect(
      screen.getAllByText(/Your role can read this section but not change it/).length,
    ).toBeGreaterThan(0);
  });

  it('can change the clinic name and status, which the matrix does grant', async () => {
    renderWith(<AppRoutes />, asInternalAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Clinic' });

    // `organisations` is rw for INTERNAL_ADMIN, so this section is editable. Only delete
    // is withheld, and nothing in this feature deletes a clinic.
    expect(screen.getByRole('button', { name: /Save clinic/i })).toBeInTheDocument();
  });
});

describe('the Sarvam tool secret', () => {
  it('shows the generated secret once, with a warning that it cannot be shown again', async () => {
    saveSarvamMapping.mockResolvedValue({ toolSecret: 'tool-secret-value-shown-once' });

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Sarvam mapping' });

    await userEvent.type(screen.getByLabelText('Sarvam app id'), 'app_123');
    await userEvent.click(screen.getByRole('button', { name: /Save sarvam mapping/i }));

    expect(await screen.findByText('tool-secret-value-shown-once')).toBeInTheDocument();
    expect(screen.getByText(/shown once/i)).toBeInTheDocument();
    // Saved without asking to regenerate: a first save mints one, and an ordinary save
    // must not.
    expect(saveSarvamMapping).toHaveBeenCalledWith(CLINIC_ID, expect.anything(), {});
  });

  const mappedClinic = () =>
    detail({
      sarvamMapping: {
        sarvamAppId: 'app_123',
        sarvamAppVersion: '1',
        sarvamDeploymentId: 'dep_123',
        sarvamConnectionId: 'conn_123',
        agentPhone: '+919000000001',
        promptVersion: 'v0-placeholder',
        toolSecretSet: true,
        toolSecretSetAt: '2026-10-03T00:00:00.000Z',
        webhookSecretSet: true,
        webhookSecretSetAt: '2026-10-03T00:00:00.000Z',
      },
    });

  it('asks before regenerating the tool secret, and says it leaves the webhook alone', async () => {
    get.mockResolvedValue(mappedClinic());

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Sarvam mapping' });

    await userEvent.click(screen.getByRole('button', { name: 'Regenerate the tool secret' }));

    // Nothing is sent on the first click: the warning names the consequence first.
    expect(saveSarvamMapping).not.toHaveBeenCalled();
    expect(screen.getByText(/cannot check availability, book/i)).toBeInTheDocument();
    expect(screen.getByText(/The webhook secret is not changed/i)).toBeInTheDocument();

    saveSarvamMapping.mockResolvedValue({ toolSecret: 'a-new-secret' });
    await userEvent.click(screen.getByRole('button', { name: 'Regenerate the tool secret' }));

    await waitFor(() => {
      expect(saveSarvamMapping).toHaveBeenCalledWith(CLINIC_ID, expect.anything(), {
        toolSecret: true,
      });
    });

    expect(await screen.findByText('a-new-secret')).toBeInTheDocument();
  });

  it('asks before regenerating the webhook secret, and says it leaves the tool secret alone', async () => {
    get.mockResolvedValue(mappedClinic());

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Sarvam mapping' });

    await userEvent.click(screen.getByRole('button', { name: 'Regenerate the webhook secret' }));

    expect(saveSarvamMapping).not.toHaveBeenCalled();
    expect(screen.getByText(/Calls stop reaching this clinic/i)).toBeInTheDocument();
    expect(screen.getByText(/The tool secret is not changed/i)).toBeInTheDocument();

    saveSarvamMapping.mockResolvedValue({ webhookSecret: 'a-new-webhook-secret' });
    await userEvent.click(screen.getByRole('button', { name: 'Regenerate the webhook secret' }));

    await waitFor(() => {
      expect(saveSarvamMapping).toHaveBeenCalledWith(CLINIC_ID, expect.anything(), {
        webhookSecret: true,
      });
    });

    expect(await screen.findByText('a-new-webhook-secret')).toBeInTheDocument();
  });

  it('stops showing an issued secret once the mapping is saved again', async () => {
    get.mockResolvedValue(mappedClinic());

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Sarvam mapping' });

    saveSarvamMapping.mockResolvedValueOnce({ webhookSecret: 'shown-once-webhook-secret' });
    await userEvent.click(screen.getByRole('button', { name: 'Regenerate the webhook secret' }));
    await userEvent.click(screen.getByRole('button', { name: 'Regenerate the webhook secret' }));
    expect(await screen.findByText('shown-once-webhook-secret')).toBeInTheDocument();

    saveSarvamMapping.mockResolvedValueOnce({});
    await userEvent.click(screen.getByRole('button', { name: /Save sarvam mapping/i }));

    await waitFor(() => {
      expect(screen.queryByText('shown-once-webhook-secret')).not.toBeInTheDocument();
    });
  });

  it('never shows a secret for a mapping that already has one', async () => {
    get.mockResolvedValue(
      detail({
        sarvamMapping: {
          sarvamAppId: 'app_123',
          sarvamAppVersion: null,
          sarvamDeploymentId: null,
          sarvamConnectionId: null,
          agentPhone: null,
          promptVersion: 'v0-placeholder',
          toolSecretSet: true,
          toolSecretSetAt: '2026-10-03T00:00:00.000Z',
          webhookSecretSet: true,
          webhookSecretSetAt: '2026-10-03T00:00:00.000Z',
        },
      }),
    );

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Sarvam mapping' });

    // Only that one exists and when it was set. The value is unrecoverable by design.
    expect(screen.getByText(/Neither secret can be shown again/)).toBeInTheDocument();
  });
});

/**
 * A clipboard the tests can read back. jsdom has none, and the console treats a missing one as
 * a failed copy, so each test that copies installs this first.
 */
const installClipboard = () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return writeText;
};

describe('creating the clinic owner', () => {
  const fillAndSubmit = async (fullName: string, email: string) => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Clinic owner' });

    await userEvent.type(screen.getByLabelText("Owner's full name"), fullName);
    await userEvent.type(screen.getByLabelText("Owner's email address"), email);
    await userEvent.click(screen.getByRole('button', { name: 'Create the clinic owner' }));
  };

  it('shows the temporary password once, with a warning and a working copy button', async () => {
    const writeText = installClipboard();
    createOwner.mockResolvedValue({
      userId: 'user-9',
      email: 'asha@sunrise.test',
      fullName: 'Asha Rao',
      temporaryPassword: 'ABCD-EFGH-JKMN-PQRS-TUVW-XYZ2',
    });

    await fillAndSubmit('Asha Rao', 'Asha@Sunrise.test');

    expect(await screen.findByText('ABCD-EFGH-JKMN-PQRS-TUVW-XYZ2')).toBeInTheDocument();
    expect(screen.getByText(/It is shown once/)).toBeInTheDocument();
    expect(
      screen.getByText(/stored only as a hash, so it cannot be shown again/),
    ).toBeInTheDocument();
    // Sent as the shared schema normalises it: the email lower-cased.
    expect(createOwner).toHaveBeenCalledWith(CLINIC_ID, {
      fullName: 'Asha Rao',
      email: 'asha@sunrise.test',
    });

    await userEvent.click(screen.getByRole('button', { name: 'Copy the password' }));

    expect(writeText).toHaveBeenCalledWith('ABCD-EFGH-JKMN-PQRS-TUVW-XYZ2');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('says plainly when copying did not work, rather than implying it did', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    createOwner.mockResolvedValue({
      userId: 'user-9',
      email: 'asha@sunrise.test',
      fullName: 'Asha Rao',
      temporaryPassword: 'ABCD-EFGH-JKMN-PQRS-TUVW-XYZ2',
    });

    await fillAndSubmit('Asha Rao', 'asha@sunrise.test');
    await userEvent.click(await screen.findByRole('button', { name: 'Copy the password' }));

    expect(await screen.findByText(/Copying did not work/)).toBeInTheDocument();
  });

  it('refuses a malformed email in the form, and sends nothing', async () => {
    await fillAndSubmit('Asha Rao', 'not-an-email');

    expect(await screen.findByText('must be an email address')).toBeInTheDocument();
    expect(createOwner).not.toHaveBeenCalled();
  });

  it('shows the server’s answer when the email is already in use', async () => {
    createOwner.mockRejectedValue(
      new ApiError({
        type: 'https://clinicai.health/problems/conflict',
        title: 'Conflict',
        status: 409,
        detail: 'An account with that email address already exists.',
      }),
    );

    await fillAndSubmit('Asha Rao', 'asha@sunrise.test');

    expect(
      await screen.findByText('An account with that email address already exists.'),
    ).toBeInTheDocument();
  });
});

describe('the prompt preview', () => {
  const preview = {
    version: 'v0-placeholder',
    approved: false,
    versionRecorded: false,
    text: 'You are the receptionist answering the telephone for Sunrise Dental.',
    readiness: {
      ready: false,
      satisfiedCount: 3,
      totalCount: 21,
      incompleteSections: ['hours'],
      missing: [
        {
          key: 'hours.collected',
          section: 'hours',
          label: 'Opening hours asked about for all seven weekdays',
        },
      ],
    },
  };

  it('renders only when asked, because every render is an audited read', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await screen.findByRole('heading', { name: 'Master prompt' });

    expect(previewPrompt).not.toHaveBeenCalled();
  });

  it('shows the text, the version, the default-version note and what is missing, and copies', async () => {
    const writeText = installClipboard();
    previewPrompt.mockResolvedValue(preview);

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await userEvent.click(await screen.findByRole('button', { name: 'Render the prompt' }));

    const text = await screen.findByLabelText('Rendered master prompt');
    expect(text).toHaveTextContent(preview.text);
    expect(screen.getByText('v0-placeholder')).toBeInTheDocument();
    expect(screen.getByText(/placeholder wording, not for real callers/)).toBeInTheDocument();
    expect(screen.getByText(/No version is recorded for this clinic yet/)).toBeInTheDocument();
    expect(
      screen.getByText('Opening hours asked about for all seven weekdays'),
    ).toBeInTheDocument();
    expect(previewPrompt).toHaveBeenCalledWith(CLINIC_ID);

    await userEvent.click(screen.getByRole('button', { name: 'Copy the prompt' }));
    expect(writeText).toHaveBeenCalledWith(preview.text);
  });

  it('says why when the prompt cannot be rendered', async () => {
    previewPrompt.mockRejectedValue(
      new ApiError({
        type: 'https://clinicai.health/problems/not-found',
        title: 'Not Found',
        status: 404,
        detail: 'That clinic was not found.',
      }),
    );

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    await userEvent.click(await screen.findByRole('button', { name: 'Render the prompt' }));

    expect(await screen.findByText('That clinic was not found.')).toBeInTheDocument();
  });
});

describe('the webhook secret on the clinic page', () => {
  const mapping = {
    sarvamAppId: 'app_123',
    sarvamAppVersion: '1',
    sarvamDeploymentId: 'dep_123',
    sarvamConnectionId: 'conn_123',
    agentPhone: '+919000000001',
    promptVersion: 'v0-placeholder',
    toolSecretSet: true,
    toolSecretSetAt: '2026-10-03T00:00:00.000Z',
  };

  it('says when it was set', async () => {
    get.mockResolvedValue(
      detail({
        sarvamMapping: {
          ...mapping,
          webhookSecretSet: true,
          webhookSecretSetAt: '2026-10-04T00:00:00.000Z',
        },
      }),
    );

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);

    expect(await screen.findByText(/^Webhook secret set on/)).toBeInTheDocument();
  });

  it('tells an older clinic it has none, and that saving makes one without touching the tool secret', async () => {
    get.mockResolvedValue(
      detail({ sarvamMapping: { ...mapping, webhookSecretSet: false, webhookSecretSetAt: null } }),
    );

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);

    expect(
      await screen.findByText(/No webhook secret yet.*leaves the tool secret alone/),
    ).toBeInTheDocument();
  });
});

describe('agent behaviour', () => {
  const stored = () =>
    detail({
      agentProfile: {
        greeting: 'Namaste',
        languages: ['hi-IN', 'en-IN'],
        tone: null,
        fullyBookedResponse: 'Offer the next day.',
        escalationRules: 'In an emergency, call 108.',
        neverPromise: ['Medical advice', 'A diagnosis'],
      },
    });

  it('shows each saved language and rule on its own line', async () => {
    get.mockResolvedValue(stored());
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);

    expect(await screen.findByLabelText('Languages')).toHaveValue('hi-IN\nen-IN');
    expect(screen.getByLabelText('What the agent must never say or promise')).toHaveValue(
      'Medical advice\nA diagnosis',
    );
  });

  it('saves after a change, sending the lists as lists', async () => {
    get.mockResolvedValue(stored());
    saveAgentProfile.mockResolvedValue(undefined);
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);

    const languages = await screen.findByLabelText('Languages');
    await userEvent.type(languages, '\nta-IN');
    await userEvent.click(screen.getByRole('button', { name: /Save agent behaviour/i }));

    await waitFor(() => {
      expect(saveAgentProfile).toHaveBeenCalledWith(
        CLINIC_ID,
        expect.objectContaining({
          languages: ['hi-IN', 'en-IN', 'ta-IN'],
          neverPromise: ['Medical advice', 'A diagnosis'],
        }),
      );
    });

    // After the save the form is reset to what was stored, and still reads one per line.
    expect(await screen.findByText('Agent behaviour saved.')).toBeInTheDocument();
    expect(screen.getByLabelText('Languages')).toHaveValue('hi-IN\nen-IN\nta-IN');
  });

  it('names a mistyped language rather than doing nothing', async () => {
    get.mockResolvedValue(stored());
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);

    const languages = await screen.findByLabelText('Languages');
    await userEvent.clear(languages);
    await userEvent.type(languages, 'hi-IN,en-IN');
    await userEvent.click(screen.getByRole('button', { name: /Save agent behaviour/i }));

    expect(await screen.findByText(/language tag like en-IN/)).toBeInTheDocument();
    expect(saveAgentProfile).not.toHaveBeenCalled();
  });
});

// The weekly report (D-048): set by the platform team, tested on their own inbox first.
describe('the weekly report', () => {
  const settings = {
    enabled: false,
    recipients: [] as string[],
    sendDay: 'MONDAY',
    sendTime: '09:00',
    timeZone: 'Asia/Kolkata',
    nextSend: null,
    lastSentWeek: null,
    emailConfigured: true,
  };

  const open = async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    return screen.findByRole('heading', { name: 'Weekly report' });
  };

  it('says when email is not set up on the server, so nothing can be sent', async () => {
    weeklyReport.mockResolvedValue({ ...settings, emailConfigured: false });
    await open();

    expect(await screen.findByText(/Email is not set up on the server yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send a test now' })).toBeDisabled();
  });

  it('saves the addresses, one per line, the switch, and the day and time', async () => {
    weeklyReport.mockResolvedValue(settings);
    saveWeeklyReport.mockResolvedValue(undefined);
    await open();

    await userEvent.type(
      await screen.findByLabelText('Send it to'),
      'me@team.test{enter}clinic@clinic.test',
    );
    await userEvent.click(screen.getByLabelText('Send the weekly report every week'));
    await userEvent.selectOptions(screen.getByLabelText('Day'), 'Friday');
    await userEvent.selectOptions(screen.getByLabelText('Time'), '6:15 PM');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(saveWeeklyReport).toHaveBeenCalledWith(CLINIC_ID, {
        enabled: true,
        recipients: ['me@team.test', 'clinic@clinic.test'],
        sendDay: 'FRIDAY',
        sendTime: '18:15',
      });
    });
    expect(await screen.findByText('Saved. The report is on.')).toBeInTheDocument();
  });

  it('says when the next report leaves, in the clinic’s time, until something is changed', async () => {
    weeklyReport.mockResolvedValue({
      ...settings,
      enabled: true,
      recipients: ['me@team.test'],
      sendDay: 'TUESDAY',
      sendTime: '18:15',
      nextSend: {
        at: '2026-12-29T12:45:00.000Z',
        week: { firstDay: '2026-12-21', lastDay: '2026-12-27' },
      },
    });
    await open();

    const next =
      'Next report: Tuesday 29 December 2026 at 6:15 PM, for the week of 21 December 2026.';
    expect(await screen.findByText(next)).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Day'), 'Friday');
    expect(screen.queryByText(next)).not.toBeInTheDocument();
  });

  it('refuses something that is not an email address, and saves nothing', async () => {
    weeklyReport.mockResolvedValue(settings);
    saveWeeklyReport.mockClear();
    await open();

    await userEvent.type(await screen.findByLabelText('Send it to'), 'not-an-email');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('"not-an-email" is not an email address.')).toBeInTheDocument();
    expect(saveWeeklyReport).not.toHaveBeenCalled();
  });

  it('sends a test to the saved addresses and says for which week', async () => {
    weeklyReport.mockResolvedValue({ ...settings, recipients: ['me@team.test'] });
    sendWeeklyReportTest.mockResolvedValue({
      sentTo: 1,
      week: { firstDay: '2026-12-14', lastDay: '2026-12-20' },
    });
    await open();

    await userEvent.click(await screen.findByRole('button', { name: 'Send a test now' }));

    expect(
      await screen.findByText(/Test sent to 1 address, for the week of 14 December 2026/),
    ).toBeInTheDocument();
    expect(sendWeeklyReportTest).toHaveBeenCalledWith(CLINIC_ID);
  });
});
