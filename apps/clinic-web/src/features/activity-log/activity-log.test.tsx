import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChangeEntry, ChangeListPage } from '@clinicai/api-client';
import {
  chooseOption,
  renderWith,
  stubClient,
  user,
  type StubRoutes,
} from '../../test-support/harness';
import { baseRoutes } from '../../test-support/fixtures';
import { ActivityLogPage } from './ActivityLogPage';

/**
 * The Activity log page (D-044): what the owner reads, and the filters they narrow it with.
 * Names and addresses are synthetic.
 */

const CHROME_ON_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const entry = (overrides: Partial<ChangeEntry>): ChangeEntry => ({
  id: '10',
  // 06:30Z is noon in the fixture clinic's Asia/Kolkata.
  changedAt: '2026-12-15T06:30:00.000Z',
  section: 'patients',
  recordId: 'patient-1',
  recordLabel: 'Test Patient One',
  operation: 'UPDATE',
  grouped: false,
  changes: [{ field: 'phone', before: '+919812300771', after: '+919812300772' }],
  actor: {
    kind: 'USER',
    userId: 'user-2',
    name: 'Test Receptionist',
    email: 'reception@test.invalid',
    role: 'STAFF',
    deviceLabel: null,
  },
  ipAddress: '192.0.2.10',
  userAgent: CHROME_ON_WINDOWS,
  ...overrides,
});

const page = (items: readonly ChangeEntry[], nextCursor: string | null = null): ChangeListPage => ({
  items,
  nextCursor,
});

const signedIn = (body: ChangeListPage) => {
  const routes: StubRoutes = { ...baseRoutes, 'GET /api/v1/change-history': { body } };
  return stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true, routes });
};

const historyRequests = (stub: ReturnType<typeof signedIn>) =>
  stub.calls.requests.filter((request) => request.path.startsWith('/api/v1/change-history'));

describe('the Activity log', () => {
  it('shows an edit with who, their email, IP, browser, and before and after', async () => {
    renderWith(<ActivityLogPage />, signedIn(page([entry({})])));

    const item = (await screen.findByText('Test Patient One', { exact: false })).closest('li');
    expect(item).not.toBeNull();
    const row = within(item as HTMLElement);

    expect(row.getByText('updated')).toBeInTheDocument();
    expect(row.getByRole('button', { name: 'Test Receptionist' })).toBeInTheDocument();
    expect(row.getByText('reception@test.invalid')).toBeInTheDocument();
    expect(row.getByText('192.0.2.10')).toBeInTheDocument();
    expect(row.getByText('Chrome on Windows')).toBeInTheDocument();

    const chip = within(row.getByText('Phone').closest('li') as HTMLElement);
    expect(chip.getByText('+91 98123 00771')).toHaveClass('line-through');
    expect(chip.getByLabelText('changed to')).toBeInTheDocument();
    expect(chip.getByText('+91 98123 00772')).toBeInTheDocument();
    expect(row.getByText(/12:00\s?pm/i)).toBeInTheDocument();
  });

  it('lists what an added record was created with, and folds a long one', async () => {
    const added = entry({
      operation: 'INSERT',
      changes: ['full_name', 'phone', 'sex', 'email', 'notes', 'contact_phone', 'area', 'city'].map(
        (field) => ({
          field,
          before: null,
          after: 'x',
        }),
      ),
    });
    renderWith(<ActivityLogPage />, signedIn(page([added])));

    expect(await screen.findByText('added')).toBeInTheDocument();
    expect(screen.getByText('Other phone')).toBeInTheDocument();
    expect(screen.queryByText('City')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '+2 more' }));
    expect(screen.getByText('City')).toBeInTheDocument();
  });

  it('shows a saved set as the days that moved, before and after', async () => {
    const hours = entry({
      section: 'doctor_working_hours',
      recordLabel: 'Dr Test Doctor',
      grouped: true,
      changes: [{ field: 'monday', before: '9:00 am to 1:00 pm', after: '10:00 am to 2:00 pm' }],
    });
    renderWith(<ActivityLogPage />, signedIn(page([hours])));

    const chip = within((await screen.findByText('Monday')).closest('li') as HTMLElement);
    expect(chip.getByText('9:00 am to 1:00 pm')).toHaveClass('line-through');
    expect(chip.getByText('10:00 am to 2:00 pm')).toBeInTheDocument();
    expect(screen.getByText('Dr Test Doctor', { exact: false })).toBeInTheDocument();
  });

  it('shows a record removed with the values it had', async () => {
    const removed = entry({
      operation: 'DELETE',
      section: 'clinic_faqs',
      recordLabel: null,
      changes: [{ field: 'question', before: 'Is there parking?', after: null }],
    });
    renderWith(<ActivityLogPage />, signedIn(page([removed])));

    expect(await screen.findByText('removed')).toBeInTheDocument();
    // The value it had, struck through, and read as "was ..." by a screen reader.
    const value = screen.getByText('Is there parking?');
    expect(value).toHaveClass('line-through');
    expect(value).toHaveTextContent('was Is there parking?');
  });

  it('says a local test came from this computer rather than showing ::1', async () => {
    renderWith(<ActivityLogPage />, signedIn(page([entry({ ipAddress: '::1' })])));

    expect(await screen.findByText('This computer (local)')).toBeInTheDocument();
  });

  it('names changes made by the AI receptionist and by ClinicAI support', async () => {
    renderWith(
      <ActivityLogPage />,
      signedIn(
        page([
          entry({
            id: '3',
            actor: {
              ...entry({}).actor,
              kind: 'VOICE_AGENT',
              userId: null,
              name: null,
              email: null,
            },
          }),
          entry({
            id: '2',
            actor: { ...entry({}).actor, userId: 'support-1', name: null, email: null },
          }),
        ]),
      ),
    );

    expect(await screen.findByText('AI receptionist')).toBeInTheDocument();
    expect(screen.getByText('ClinicAI support')).toBeInTheDocument();
  });

  it('narrows to one person when their name is clicked', async () => {
    const stub = signedIn(page([entry({})]));
    renderWith(<ActivityLogPage />, stub);

    await userEvent.click(await screen.findByRole('button', { name: 'Test Receptionist' }));

    expect(await screen.findByText('Changes by Test Receptionist')).toBeInTheDocument();
    expect(historyRequests(stub).at(-1)?.path).toContain('actorUserId=user-2');
  });

  it('filters by section', async () => {
    const stub = signedIn(page([entry({})]));
    renderWith(<ActivityLogPage />, stub);
    await screen.findByText('updated');

    await chooseOption(screen.getByLabelText('Section'), 'Appointments');

    expect(historyRequests(stub).at(-1)?.path).toContain('section=appointments');
  });

  it('pages on with the cursor the API gave', async () => {
    const stub = signedIn(page([entry({})], '10'));
    renderWith(<ActivityLogPage />, stub);
    await screen.findByText('updated');

    await userEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(historyRequests(stub).at(-1)?.path).toContain('cursor=10');
  });

  it('says so when there is nothing yet', async () => {
    renderWith(<ActivityLogPage />, signedIn(page([])));

    expect(await screen.findByText('No activity yet')).toBeInTheDocument();
  });

  it('offers a retry when the log cannot be loaded', async () => {
    const routes: StubRoutes = {
      ...baseRoutes,
      'GET /api/v1/change-history': { status: 500, body: { title: 'Server error', status: 500 } },
    };
    renderWith(
      <ActivityLogPage />,
      stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true, routes }),
    );

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
