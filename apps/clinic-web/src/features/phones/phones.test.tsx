import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AiHoursView, DeviceDetail, DeviceSim, DeviceSummary } from '@clinicai/api-client';
import { renderWith, stubClient, toasts, user } from '../../test-support/harness';
import { baseRoutes } from '../../test-support/fixtures';
import { ClinicPhones } from './ClinicPhones';

/**
 * The Clinic phones tab of the Mobile App page (D-034): the clinic's CallFlow phones, their
 * SIMs, and the clinic's AI hours each phone follows (D-042), shown here read-only. What is
 * worth pinning: the list pages and searches, the hours cannot be changed from here and the
 * way to the tab where they can is offered, and signing a phone out asks first.
 */

// Synthetic, like every value in these fixtures.
const PHONE_ID = '0193f000-0000-7000-8000-000000000001';
const OTHER_PHONE_ID = '0193f000-0000-7000-8000-000000000002';
const SIM_1 = '0193f000-0000-7000-8000-000000000011';
const SIM_2 = '0193f000-0000-7000-8000-000000000012';
const HOURS_ID = '0193f000-0000-7000-8000-000000000021';

const sim = (overrides: Partial<DeviceSim> = {}): DeviceSim => ({
  id: SIM_1,
  slot: 1,
  simName: 'Clinic line',
  carrierName: 'Jio',
  phoneNumber: '+919800000001',
  forwardingStatus: 'VERIFIED',
  verifiedAt: '2026-12-01T05:00:00.000Z',
  removed: false,
  updatedAt: '2026-12-01T05:00:00.000Z',
  ...overrides,
});

const lunch: AiHoursView = {
  id: HOURS_ID,
  name: 'Lunch break',
  daysMask: 31,
  startMinute: 13 * 60,
  endMinute: 14 * 60,
  enabled: true,
  allPhones: true,
  phones: [],
  removedSimIds: [],
  version: 3,
  createdBy: 'Test Person',
  updatedBy: 'Test Person',
  createdAt: '2026-12-01T05:00:00.000Z',
  updatedAt: '2026-12-02T05:00:00.000Z',
};

const summary = (overrides: Partial<DeviceSummary> = {}): DeviceSummary => ({
  id: PHONE_ID,
  label: 'Reception phone',
  manufacturer: 'Xiaomi',
  model: 'Redmi Note 12',
  androidVersion: '14',
  appVersion: '1.0.0',
  signedIn: true,
  signedInBy: 'Test Person',
  signedInAt: '2026-12-01T04:00:00.000Z',
  lastSeenAt: '2026-12-09T04:00:00.000Z',
  createdAt: '2026-12-01T04:00:00.000Z',
  callRouting: 'AI_HOURS',
  callRoutingUpdatedAt: null,
  sims: [
    sim(),
    sim({
      id: SIM_2,
      slot: 2,
      simName: null,
      carrierName: 'Vi',
      phoneNumber: null,
      forwardingStatus: 'NOT_SET',
      verifiedAt: null,
    }),
  ],
  ...overrides,
});

const detail = (overrides: Partial<DeviceDetail> = {}): DeviceDetail => ({
  ...summary(),
  timezone: 'Asia/Kolkata',
  ...overrides,
});

const hours = (items: readonly AiHoursView[]) => ({ body: { timezone: 'Asia/Kolkata', items } });

const LIST = 'GET /api/v1/devices';
const DETAIL = `GET /api/v1/devices/${PHONE_ID}`;
const HOURS = 'GET /api/v1/ai-hours';

const owner = (routes: Record<string, { status?: number; body?: unknown }>) =>
  stubClient({
    user: user('CLINIC_OWNER'),
    bootSucceeds: true,
    routes: {
      ...baseRoutes,
      [LIST]: { body: { items: [summary()], nextCursor: null } },
      [DETAIL]: { body: detail() },
      [HOURS]: hours([lunch]),
      ...routes,
    },
  });

const writes = (stub: ReturnType<typeof owner>) =>
  stub.calls.requests.filter((request) => request.method !== 'GET');

describe('the Clinic phones section', () => {
  it('lists every phone and shows the first one with its SIMs and the AI hours it follows', async () => {
    renderWith(
      <ClinicPhones />,
      owner({
        [LIST]: {
          body: {
            items: [
              summary(),
              summary({ id: OTHER_PHONE_ID, label: 'Doctor phone', signedIn: false }),
            ],
            nextCursor: null,
          },
        },
      }),
    );

    const list = await screen.findByRole('list', { name: 'Phones' });
    expect(within(list).getAllByRole('button')).toHaveLength(2);
    expect(within(list).getByText('Signed out')).toBeInTheDocument();
    // Each SIM's forwarding is said in words as well as colour.
    expect(within(list).getAllByText(': Forwarding not set up')).toHaveLength(2);
    expect(screen.queryByRole('searchbox', { name: 'Search phones' })).not.toBeInTheDocument();

    expect(await screen.findByRole('region', { name: 'SIM 1: Jio' })).toBeInTheDocument();
    const followed = await screen.findByRole('list', { name: 'AI hours on SIM 1' });
    expect(within(followed).getByText('1:00 PM to 2:00 PM')).toBeInTheDocument();
    expect(within(followed).getByRole('img', { name: 'Mon to Fri' })).toBeInTheDocument();
    expect(within(followed).getByText('Lunch break')).toBeInTheDocument();
    // Shown here, changed only on the AI hours tab.
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Delete / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add AI hours/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'SIM 2: Vi' })).toBeInTheDocument();
    expect(screen.getByText('Forwarding not set up')).toBeInTheDocument();
    expect(screen.getByText(/only after call forwarding is set up and tested/)).toBeInTheDocument();
  });

  it('shows a single phone without a picker, and marks a window that runs past midnight', async () => {
    renderWith(
      <ClinicPhones />,
      owner({
        [HOURS]: hours([
          { ...lunch, name: null, daysMask: 127, startMinute: 20 * 60, endMinute: 9 * 60 },
        ]),
      }),
    );

    expect(await screen.findAllByText('8:00 PM to 9:00 AM')).not.toHaveLength(0);
    expect(screen.getAllByText('Next day')).not.toHaveLength(0);
    expect(screen.queryByRole('list', { name: 'Phones' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Reception phone' })).toBeInTheDocument();
  });

  it('opens on a phone that is signed in when none was chosen', async () => {
    renderWith(
      <ClinicPhones />,
      owner({
        [LIST]: {
          body: {
            items: [
              summary({ id: OTHER_PHONE_ID, label: 'Doctor phone', signedIn: false }),
              summary(),
            ],
            nextCursor: null,
          },
        },
      }),
    );

    const list = await screen.findByRole('list', { name: 'Phones' });
    expect(within(list).getByRole('button', { current: true })).toHaveTextContent(
      'Reception phone',
    );
    expect(await screen.findAllByText('Lunch break')).not.toHaveLength(0);
  });

  it('pages a long list five at a time, signed-in phones first, and searches it', async () => {
    const many = Array.from({ length: 8 }, (_, index) =>
      summary({
        id: `0193f000-0000-7000-8000-0000000001${String(index).padStart(2, '0')}`,
        label: index === 0 ? 'Spare phone' : `Room ${String(index)}`,
        signedIn: index !== 0,
        sims: [sim({ phoneNumber: `+91980000010${String(index)}` })],
      }),
    );
    renderWith(
      <ClinicPhones />,
      owner({
        [LIST]: { body: { items: many, nextCursor: null } },
        [`GET /api/v1/devices/${many[1]!.id}`]: { body: detail({ id: many[1]!.id }) },
      }),
    );

    const list = await screen.findByRole('list', { name: 'Phones' });
    expect(within(list).getAllByRole('button')).toHaveLength(5);
    expect(screen.getByText('1 to 5 of 8')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous phones' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Next phones' }));
    expect(screen.getByText('6 to 8 of 8')).toBeInTheDocument();
    const lastPage = within(screen.getByRole('list', { name: 'Phones' }))
      .getAllByRole('button')
      .map((button) => button.querySelector('strong')?.textContent);
    expect(lastPage.at(-1)).toBe('Spare phone');

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search phones' }), '+919800000103');
    const found = screen.getByRole('list', { name: 'Phones' });
    expect(within(found).getAllByRole('button')).toHaveLength(1);
    expect(within(found).getByText('Room 3')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next phones' })).not.toBeInTheDocument();

    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search phones' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search phones' }), 'nothing');
    expect(screen.getByText('No phone matches “nothing”.')).toBeInTheDocument();
  });

  it('opens the list on the page that holds the phone in the address', async () => {
    const many = Array.from({ length: 8 }, (_, index) =>
      summary({
        id: `0193f000-0000-7000-8000-0000000001${String(index).padStart(2, '0')}`,
        label: `Room ${String(index)}`,
      }),
    );
    const chosen = many[6]!;
    renderWith(
      <ClinicPhones />,
      owner({
        [LIST]: { body: { items: many, nextCursor: null } },
        [`GET /api/v1/devices/${chosen.id}`]: { body: detail({ id: chosen.id }) },
      }),
      [`/mobile-app?tab=phones&phone=${chosen.id}`],
    );

    const list = await screen.findByRole('list', { name: 'Phones' });
    expect(screen.getByText('6 to 8 of 8')).toBeInTheDocument();
    expect(within(list).getByRole('button', { current: true })).toHaveTextContent('Room 6');
  });

  it('lists the phone’s hours under each SIM in week order, and opens the AI hours tab', async () => {
    const at = (id: string, daysMask: number): AiHoursView => ({
      ...lunch,
      id: `0193f000-0000-7000-8000-0000000002${id}`,
      name: `Window ${id}`,
      daysMask,
    });
    const onOpenHours = vi.fn();
    renderWith(
      <ClinicPhones onOpenHours={onOpenHours} />,
      owner({ [HOURS]: hours([at('04', 8), at('01', 1), at('03', 4), at('02', 2), at('05', 16)]) }),
    );

    for (const slot of ['SIM 1', 'SIM 2']) {
      const followed = await screen.findByRole('list', { name: `AI hours on ${slot}` });
      expect(
        within(followed)
          .getAllByRole('listitem')
          .map((item) => within(item).getByText(/^Window /).textContent),
      ).toEqual(['Window 01', 'Window 02', 'Window 03', 'Window 04', 'Window 05']);
    }

    await userEvent.click(screen.getByRole('button', { name: 'Change AI hours' }));
    expect(onOpenHours).toHaveBeenCalledOnce();
  });

  it('says when the phone has no AI hours yet, and offers to set them', async () => {
    renderWith(<ClinicPhones onOpenHours={() => undefined} />, owner({ [HOURS]: hours([]) }));

    expect(await screen.findAllByText(/No AI hours reach this phone yet/)).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Set AI hours' })).toBeInTheDocument();
  });

  it('shows only the hours this phone follows: those for all phones and those naming it', async () => {
    renderWith(
      <ClinicPhones />,
      owner({
        [HOURS]: hours([
          { ...lunch, name: 'Everyone' },
          {
            ...lunch,
            id: '0193f000-0000-7000-8000-000000000031',
            name: 'Just this phone',
            startMinute: 9 * 60,
            endMinute: 10 * 60,
            allPhones: false,
            phones: [{ id: PHONE_ID, label: 'Reception phone' }],
          },
          {
            ...lunch,
            id: '0193f000-0000-7000-8000-000000000032',
            name: 'Another phone',
            startMinute: 11 * 60,
            endMinute: 12 * 60,
            allPhones: false,
            phones: [{ id: OTHER_PHONE_ID, label: 'Doctor phone' }],
          },
        ]),
      }),
    );

    const followed = await screen.findByRole('list', { name: 'AI hours on SIM 1' });
    expect(within(followed).getByText('Everyone')).toBeInTheDocument();
    expect(within(followed).getByText('All phones')).toBeInTheDocument();
    expect(within(followed).getByText('Just this phone')).toBeInTheDocument();
    expect(within(followed).queryByText('Another phone')).not.toBeInTheDocument();
  });

  it('leaves out a SIM that is no longer in the phone', async () => {
    renderWith(
      <ClinicPhones />,
      owner({
        [DETAIL]: {
          body: detail({
            sims: [sim(), sim({ id: SIM_2, slot: 2, carrierName: 'Vi', removed: true })],
          }),
        },
      }),
    );

    expect(await screen.findByRole('region', { name: 'SIM 1: Jio' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'SIM 2: Vi' })).not.toBeInTheDocument();
  });

  it('says how to add a phone when none has signed in', async () => {
    renderWith(<ClinicPhones />, owner({ [LIST]: { body: { items: [], nextCursor: null } } }));

    expect(await screen.findByText('No phone signed in yet')).toBeInTheDocument();
  });

  it('offers a retry when the phones could not be loaded', async () => {
    renderWith(
      <ClinicPhones />,
      owner({
        [LIST]: {
          status: 500,
          body: { type: 'about:blank', title: 'Error', status: 500, detail: 'Something failed.' },
        },
      }),
    );

    expect(await screen.findByText('Something failed.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('signs a phone out only after asking, and says what that does', async () => {
    const stub = owner({ [`POST /api/v1/devices/${PHONE_ID}/sign-out`]: { status: 204 } });
    renderWith(<ClinicPhones />, stub);

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out this phone' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign out Reception phone?' });
    expect(within(dialog).getByText(/rings for every call/)).toBeInTheDocument();
    expect(writes(stub)).toHaveLength(0);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign out' }));

    await waitFor(() => {
      expect(writes(stub)).toHaveLength(1);
    });
    expect(writes(stub)[0]).toMatchObject({
      method: 'POST',
      path: `/api/v1/devices/${PHONE_ID}/sign-out`,
    });
    expect(await toasts().findByText('Phone signed out')).toBeInTheDocument();
  });

  it('removes hours from one SIM only, keeping them listed there to add back', async () => {
    const path = `/api/v1/ai-hours/${HOURS_ID}/removed-sims/${SIM_1}`;
    const stub = owner({ [`PUT ${path}`]: { body: { ...lunch, removedSimIds: [SIM_1] } } });
    renderWith(<ClinicPhones />, stub);

    const simOne = await screen.findByRole('list', { name: 'AI hours on SIM 1' });
    await userEvent.click(
      within(simOne).getByRole('button', {
        name: 'Remove Mon to Fri, 1:00 PM to 2:00 PM from SIM 1',
      }),
    );

    await waitFor(() => {
      expect(writes(stub)).toHaveLength(1);
    });
    expect(writes(stub)[0]).toMatchObject({ method: 'PUT', path });
    expect(
      await toasts().findByText('Mon to Fri, 1:00 PM to 2:00 PM removed from SIM 1'),
    ).toBeInTheDocument();
  });

  it('marks hours removed from a SIM, on that SIM only, and puts them back', async () => {
    const path = `/api/v1/ai-hours/${HOURS_ID}/removed-sims/${SIM_1}`;
    const stub = owner({
      [HOURS]: hours([{ ...lunch, removedSimIds: [SIM_1] }]),
      [`DELETE ${path}`]: { body: lunch },
    });
    renderWith(<ClinicPhones />, stub);

    const simOne = await screen.findByRole('list', { name: 'AI hours on SIM 1' });
    const simTwo = screen.getByRole('list', { name: 'AI hours on SIM 2' });
    expect(within(simOne).getByText('Removed from this SIM')).toBeInTheDocument();
    expect(within(simTwo).queryByText('Removed from this SIM')).not.toBeInTheDocument();
    expect(
      within(simTwo).getByRole('button', { name: /^Remove .* from SIM 2$/ }),
    ).toBeInTheDocument();

    await userEvent.click(
      within(simOne).getByRole('button', {
        name: 'Add Mon to Fri, 1:00 PM to 2:00 PM back to SIM 1',
      }),
    );

    await waitFor(() => {
      expect(writes(stub)).toHaveLength(1);
    });
    expect(writes(stub)[0]).toMatchObject({ method: 'DELETE', path });
  });

  it('says the hours are not used on a SIM until its forwarding is tested', async () => {
    renderWith(<ClinicPhones />, owner({}));

    const note = 'Not used on this SIM until call forwarding is set up and tested on the phone.';
    const untested = await screen.findByRole('region', { name: 'SIM 2: Vi' });
    expect(await within(untested).findByText(note)).toBeInTheDocument();
    expect(within(untested).getByText('Lunch break')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'SIM 1: Jio' })).queryByText(note)).toBe(null);
  });

  it('says when the phone does not use its AI hours because of how it answers', async () => {
    renderWith(
      <ClinicPhones />,
      owner({ [DETAIL]: { body: detail({ callRouting: 'ALWAYS_AI' }) } }),
    );

    expect(
      await screen.findByText(/This phone is set to Always AI, so it does not use its AI hours/),
    ).toBeInTheDocument();
  });

  it('shows a signed-out phone without the sign-out button', async () => {
    renderWith(
      <ClinicPhones />,
      owner({
        [DETAIL]: { body: detail({ signedIn: false, signedInBy: null, signedInAt: null }) },
      }),
    );

    expect(
      await screen.findByText(/This phone is signed out, so it rings for every call/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign out this phone' })).not.toBeInTheDocument();
  });
});
