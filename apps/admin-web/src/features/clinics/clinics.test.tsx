import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@clinicai/api-client';
import type { ClinicDetailView, OrganisationPage } from '@clinicai/api-client';
import { READ_ONLY_GRANTS, type AdminGrants } from '@clinicai/shared';
import { CLINIC_ID, detail, summary } from '../../test-support/clinics';
import { chooseOption, renderWith, stubClient, user } from '../../test-support/harness';
import { AppRoutes } from '../../app/routes';
import { CLINIC_SECTIONS, CLINIC_TABS } from './clinicSections';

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
const saveAgentProfile = vi.fn();
const saveTelephony = vi.fn();
const users = vi.fn();
const weeklyReport = vi.fn();
const saveWeeklyReport = vi.fn();
const sendWeeklyReportTest = vi.fn();

vi.mock('../../lib/clinicsApi', () => ({
  clinicsApi: {
    list: (...args: unknown[]) => list(...args) as Promise<OrganisationPage>,
    get: (...args: unknown[]) => get(...args) as Promise<ClinicDetailView>,
    create: (...args: unknown[]) => create(...args) as Promise<unknown>,
    update: (...args: unknown[]) => update(...args) as Promise<void>,
    saveAgentProfile: (...args: unknown[]) => saveAgentProfile(...args) as Promise<void>,
    saveTelephony: (...args: unknown[]) => saveTelephony(...args) as Promise<void>,
    users: (...args: unknown[]) => users(...args) as Promise<unknown>,
    weeklyReport: (...args: unknown[]) => weeklyReport(...args) as Promise<unknown>,
    saveWeeklyReport: (...args: unknown[]) => saveWeeklyReport(...args) as Promise<void>,
    sendWeeklyReportTest: (...args: unknown[]) => sendWeeklyReportTest(...args) as Promise<unknown>,
  },
}));

const asSuperAdmin = () => stubClient({ user: user('SUPER_ADMIN'), bootSucceeds: true });
const asInternalAdmin = (grants: AdminGrants = READ_ONLY_GRANTS) =>
  stubClient({ user: user('INTERNAL_ADMIN'), bootSucceeds: true, grants });
/** Reads everything, and changes only the clinic's address and hours. */
const OFFICE: AdminGrants = {
  ...READ_ONLY_GRANTS,
  profile: ['read', 'update'],
  hours: ['read', 'update'],
};

beforeEach(() => {
  vi.clearAllMocks();
  list.mockResolvedValue({ items: [summary()], nextCursor: null });
  get.mockResolvedValue(detail());
  users.mockResolvedValue({ items: [] });
});

describe('the clinic list', () => {
  it('says how the agent and the setup of each clinic are doing', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics']);
    const row = await screen.findByRole('row', { name: /Sunrise Dental/ });

    expect(within(row).getByText('Not connected')).toBeInTheDocument();
    expect(row).toHaveTextContent('3 of 21 done');
    expect(row).toHaveTextContent('+919876543210');
  });

  it('says so once a clinic is finished', async () => {
    const finished = {
      setup: { ready: true, satisfiedCount: 21, totalCount: 21 },
      voiceAgentState: 'LIVE',
    };
    list.mockResolvedValue({ items: [summary(finished)], nextCursor: null });
    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics']);
    const row = await screen.findByRole('row', { name: /Sunrise Dental/ });

    expect(within(row).getByText('Connected')).toBeInTheDocument();
    expect(row).toHaveTextContent('Finished');
  });

  it('says so, and offers the next step, when there are no clinics at all', async () => {
    list.mockResolvedValue({ items: [], nextCursor: null });

    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics']);

    expect(await screen.findByText('No clinics yet')).toBeInTheDocument();
    // An empty state that names the next action, rather than one that reads as a fault.
    expect(screen.getByRole('link', { name: 'Add the first clinic' })).toBeInTheDocument();
  });

  it('distinguishes an empty search from an empty platform', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics']);
    await screen.findByRole('row', { name: /Sunrise Dental/ });

    list.mockResolvedValue({ items: [], nextCursor: null });
    await userEvent.type(screen.getByLabelText('Search'), 'nothing matches this');

    // The two need different next actions, so they must not share one message.
    expect(await screen.findByText('No clinics match')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear the filters' })).toBeInTheDocument();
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

  it('filters by status on the server', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics']);
    await screen.findByRole('row', { name: /Sunrise Dental/ });

    await chooseOption(screen.getByLabelText('Status'), 'Suspended');

    await waitFor(() => {
      expect(list).toHaveBeenCalledWith(expect.objectContaining({ status: 'SUSPENDED' }));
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

  it('offers the add control only to an internal admin who was given it', async () => {
    const { unmount } = renderWith(
      <AppRoutes />,
      asInternalAdmin({ ...READ_ONLY_GRANTS, clinics: ['read', 'write'] }),
      ['/clinics'],
    );
    expect(await screen.findByRole('link', { name: 'Add clinic' })).toBeInTheDocument();
    unmount();

    renderWith(<AppRoutes />, asInternalAdmin(), ['/clinics']);
    expect(await screen.findByText('Sunrise Dental')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add clinic' })).not.toBeInTheDocument();
  });
});

describe('creating a clinic', () => {
  it('sends the three fields and goes on to the setup of the clinic it created', async () => {
    create.mockResolvedValue({ organisationId: CLINIC_ID, name: 'Sunrise Dental' });

    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics/new']);

    await userEvent.type(await screen.findByLabelText('Clinic name'), 'Sunrise Dental');
    await userEvent.clear(screen.getByLabelText('Time zone'));
    await userEvent.type(screen.getByLabelText('Time zone'), 'Asia/Kolkata');
    await userEvent.type(screen.getByLabelText('Clinic phone number'), '98765 43210');

    await userEvent.click(screen.getByRole('button', { name: 'Create and continue' }));

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        name: 'Sunrise Dental',
        timezone: 'Asia/Kolkata',
        // Normalised by the shared schema before it is sent, not left to the server.
        clinicPhone: '+919876543210',
      });
    });

    // Straight on to the next question, for the clinic that now exists.
    expect(
      await screen.findByRole('heading', { name: 'Set up Sunrise Dental' }),
    ).toBeInTheDocument();
  });

  it('refuses an unusable phone number and a bad time zone without calling the server', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), ['/clinics/new']);

    await userEvent.type(await screen.findByLabelText('Clinic name'), 'Sunrise Dental');
    await userEvent.clear(screen.getByLabelText('Time zone'));
    // `IST` is accepted by Intl and resolves to a zone with no daylight rules, which is
    // exactly why the schema refuses it.
    await userEvent.type(screen.getByLabelText('Time zone'), 'IST');
    await userEvent.type(screen.getByLabelText('Clinic phone number'), '12345');

    await userEvent.click(screen.getByRole('button', { name: 'Create and continue' }));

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
    await userEvent.click(screen.getByRole('button', { name: 'Create and continue' }));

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
    await userEvent.click(screen.getByRole('button', { name: 'Create and continue' }));

    // The `body.` prefix is stripped so the error lands on the form's own field rather
    // than being shown as an unattributed message.
    expect(await screen.findByText('That name is reserved.')).toBeInTheDocument();
  });

  it('is unreachable by a clinic role, which belongs in the other application', async () => {
    /**
     * No clinic role reaches any page in this console (D-010). A CLINIC_OWNER has
     * `organisations` read in the matrix, which means their OWN clinic, and that is not
     * access to the platform-wide screens this console shows.
     */
    renderWith(<AppRoutes />, stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true }), [
      '/clinics/new',
    ]);

    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument();
  });
});

describe('the clinic detail page', () => {
  it('opens on what is left to do, and links each step', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);

    expect(await screen.findByRole('heading', { name: 'Sunrise Dental' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Continue setup' })).toHaveAttribute(
      'href',
      `/clinics/${CLINIC_ID}/setup`,
    );
    expect(screen.getByRole('link', { name: /AI agent, not done yet/ })).toHaveAttribute(
      'href',
      `/clinics/${CLINIC_ID}/setup/agent`,
    );
    expect(screen.getByRole('link', { name: /Greeting, done/ })).toBeInTheDocument();

    const tabs = within(screen.getByRole('navigation', { name: 'Clinic' }));
    expect(tabs.getAllByRole('link')).toHaveLength(CLINIC_TABS.length + 1);
  });

  it.each(CLINIC_SECTIONS)('opens $title at its own address', async ({ slug, title }) => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/${slug}`]);
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
  });

  it('shows only the sections of the tab that is open', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/hours`]);
    const sections = within(await screen.findByRole('navigation', { name: 'Clinic settings' }));

    // The four of the clinic dashboard's own Settings page, in its order (D-009).
    expect(sections.getAllByRole('link').map((link) => link.textContent)).toEqual([
      expect.stringContaining('Clinic profile'),
      expect.stringContaining('Opening hours'),
      expect.stringContaining('Doctor availability'),
      expect.stringContaining('Booking preferences'),
    ]);
    expect(screen.queryByRole('link', { name: /Master prompt/ })).not.toBeInTheDocument();
  });

  it('opens a tab of the small-screen menu to its sections, and closes on the one chosen', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/hours`]);
    await userEvent.click(await screen.findByRole('button', { name: /^Section:/ }));
    const menu = within(screen.getByRole('navigation', { name: 'Clinic sections' }));

    // It starts on the tab the page is in, and only one is open at a time.
    expect(menu.getByRole('link', { name: /^Opening hours/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await userEvent.click(menu.getByRole('button', { name: /^AI agent/ }));
    expect(menu.queryByRole('link', { name: /^Opening hours/ })).not.toBeInTheDocument();
    await userEvent.click(menu.getByRole('link', { name: 'Master prompt' }));

    expect(await screen.findByRole('heading', { name: 'Master prompt' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Clinic sections' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Section:/ })).toHaveTextContent(
      /AI agent.*Master prompt/,
    );
  });

  it('closes the small-screen menu on Escape and gives the focus back', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}`]);
    const trigger = await screen.findByRole('button', { name: /^Section:/ });
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('button', { name: /^Records/ }));
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('navigation', { name: 'Clinic sections' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('sends an address that names no section to the overview', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/nonsense`]);
    expect(await screen.findByRole('heading', { name: 'Finish the setup' })).toBeInTheDocument();
  });

  it('asks before leaving unsaved changes, and keeps them when told to stay', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/status`]);
    await userEvent.type(await screen.findByLabelText('Time zone'), 'x');

    await userEvent.click(screen.getByRole('link', { name: 'Overview' }));
    const question = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    await userEvent.click(within(question).getByRole('button', { name: 'Stay on this page' }));
    expect(screen.getByLabelText('Time zone')).toHaveValue('Asia/Kolkatax');

    await userEvent.click(screen.getByRole('link', { name: 'Overview' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Leave anyway' }));
    expect(await screen.findByRole('heading', { name: 'Finish the setup' })).toBeInTheDocument();
  });

  it('puts the saved answers back when changes are discarded', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/status`]);
    await userEvent.type(await screen.findByLabelText('Time zone'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));

    expect(screen.getByLabelText('Time zone')).toHaveValue('Asia/Kolkata');
    expect(screen.queryByText('You have unsaved changes')).not.toBeInTheDocument();
  });

  it('suspends a clinic only after saying what that does', async () => {
    update.mockResolvedValue(undefined);
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/status`]);

    await chooseOption(await screen.findByLabelText('Status'), /^Suspended/);
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(/stops this clinic's staff signing in/)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Suspend clinic' }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith(
        CLINIC_ID,
        expect.objectContaining({ status: 'SUSPENDED' }),
      );
    });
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

describe('what an internal admin may do', () => {
  it.each(['services', 'doctors'])('reads %s and changes nothing', async (slug) => {
    renderWith(<AppRoutes />, asInternalAdmin(), [`/clinics/${CLINIC_ID}/${slug}`]);

    expect(await screen.findByText(/You can see this section but not change it/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(Save|Add)/ })).not.toBeInTheDocument();
  });

  it('changes a section they were given to change', async () => {
    renderWith(<AppRoutes />, asInternalAdmin(OFFICE), [`/clinics/${CLINIC_ID}/hours`]);
    expect(await screen.findByRole('button', { name: 'Save weekly schedule' })).toBeVisible();
  });

  it('is not sent to a setup step it cannot save', async () => {
    renderWith(<AppRoutes />, asInternalAdmin(OFFICE), [`/clinics/${CLINIC_ID}`]);
    expect(await screen.findByText('Doctors and services')).toBeVisible();
    expect(screen.queryByRole('link', { name: /Doctors and services/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Address and hours/ })).toBeVisible();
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
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/weekly-report`]);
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
    await chooseOption(screen.getByLabelText('Day'), 'Friday');
    await chooseOption(screen.getByLabelText('Time'), '6:15 PM');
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

    await chooseOption(screen.getByLabelText('Day'), 'Friday');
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
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/greeting`]);

    expect(await screen.findByLabelText('Languages')).toHaveValue('hi-IN\nen-IN');
    expect(screen.getByLabelText('What the agent must never say or promise')).toHaveValue(
      'Medical advice\nA diagnosis',
    );
  });

  it('saves after a change, sending the lists as lists', async () => {
    get.mockResolvedValue(stored());
    saveAgentProfile.mockResolvedValue(undefined);
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/greeting`]);

    const languages = await screen.findByLabelText('Languages');
    await userEvent.type(languages, '\nta-IN');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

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
    expect(await screen.findByText('Greeting and tone saved.')).toBeInTheDocument();
    expect(screen.getByLabelText('Languages')).toHaveValue('hi-IN\nen-IN\nta-IN');
  });

  it('names a mistyped language rather than doing nothing', async () => {
    get.mockResolvedValue(stored());
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/greeting`]);

    const languages = await screen.findByLabelText('Languages');
    await userEvent.clear(languages);
    await userEvent.type(languages, 'hi-IN,en-IN');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(/language tag like en-IN/)).toBeInTheDocument();
    expect(saveAgentProfile).not.toHaveBeenCalled();
  });
});
