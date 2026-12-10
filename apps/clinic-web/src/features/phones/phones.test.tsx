import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AiHoursView, DeviceDetail, DeviceSim, DeviceSummary } from '@clinicai/api-client';
import { renderWith, stubClient, toasts, user } from '../../test-support/harness';
import { baseRoutes } from '../../test-support/fixtures';
import { ClinicPhones } from './ClinicPhones';
import {
  describeDays,
  describeOrigin,
  describeSim,
  describeWindow,
  fromClock,
  runsPastMidnight,
  toClock,
} from './aiHours';

/**
 * The Clinic phones section of the Mobile App page (D-034): the clinic's CallFlow phones and
 * the AI hours on each SIM, the
 * same rows the phone edits. What is worth pinning: the days and times read the way the phone
 * shows them, every write sends the version it was made against, a row changed on the phone
 * meanwhile is not overwritten, and signing a phone out asks first.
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
  deviceId: PHONE_ID,
  simId: SIM_1,
  simSlot: 1,
  name: 'Lunch break',
  daysMask: 31,
  startMinute: 13 * 60,
  endMinute: 14 * 60,
  enabled: true,
  version: 3,
  createdFrom: { source: 'DEVICE', userName: null },
  updatedFrom: { source: 'DEVICE', userName: null },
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
  aiHoursCount: 1,
  ...overrides,
});

const detail = (overrides: Partial<DeviceDetail> = {}): DeviceDetail => ({
  ...summary(),
  timezone: 'Asia/Kolkata',
  aiHours: [lunch],
  ...overrides,
});

const LIST = 'GET /api/v1/devices';
const DETAIL = `GET /api/v1/devices/${PHONE_ID}`;
const ITEM = `/api/v1/devices/${PHONE_ID}/ai-hours/${HOURS_ID}`;

const conflict = (type: string, detailText: string) => ({
  status: 409,
  body: {
    type: `https://clinicai.health/problems/${type}`,
    title: 'Conflict',
    status: 409,
    detail: detailText,
  },
});

const owner = (routes: Record<string, { status?: number; body?: unknown }>) =>
  stubClient({
    user: user('CLINIC_OWNER'),
    bootSucceeds: true,
    routes: {
      ...baseRoutes,
      [LIST]: { body: { items: [summary()], nextCursor: null } },
      [DETAIL]: { body: detail() },
      ...routes,
    },
  });

const writes = (stub: ReturnType<typeof owner>) =>
  stub.calls.requests.filter((request) => request.method !== 'GET');

/** Opens one time picker, chooses a whole hour, and closes it again. */
const chooseTime = async (label: string, hour: number, period: 'AM' | 'PM') => {
  await userEvent.click(screen.getByRole('button', { name: label }));
  const panel = screen.getByRole('group', { name: `${label}: hour, minute and AM or PM` });
  await userEvent.click(within(panel).getByRole('button', { name: period }));
  await userEvent.click(within(panel).getByRole('button', { name: `${String(hour)} o'clock` }));
  await userEvent.click(within(panel).getByRole('button', { name: '00 minutes' }));
  await userEvent.click(screen.getByRole('button', { name: label }));
};

describe('how AI hours are described', () => {
  it('writes days as the phone does, Monday first', () => {
    expect(describeDays(127)).toBe('Every day');
    expect(describeDays(31)).toBe('Mon to Fri');
    expect(describeDays(1 | 4 | 16)).toBe('Mon, Wed, Fri');
    expect(describeDays(32 | 64)).toBe('Sat, Sun');
    expect(describeDays(64)).toBe('Sun');
  });

  it('says when hours run past midnight, and treats an end of midnight as the same day', () => {
    expect(describeWindow(13 * 60, 14 * 60)).toBe('1:00 PM to 2:00 PM');
    expect(describeWindow(20 * 60, 9 * 60)).toBe('8:00 PM to 9:00 AM next day');
    expect(describeWindow(18 * 60, 0)).toBe('6:00 PM to midnight');
    expect(runsPastMidnight(20 * 60, 9 * 60)).toBe(true);
    expect(runsPastMidnight(18 * 60, 0)).toBe(false);
  });

  it('round-trips the time picker value', () => {
    expect(toClock(9 * 60 + 5)).toBe('09:05');
    expect(fromClock('09:05')).toBe(9 * 60 + 5);
    expect(fromClock('')).toBeUndefined();
  });

  it('names the SIM by what the phone knows, and the origin by the phone model or the user', () => {
    expect(describeSim(sim())).toBe('SIM 1 · Clinic line · Jio · +919800000001');
    expect(describeSim(sim({ simName: 'Jio', phoneNumber: null }))).toBe('SIM 1 · Jio');
    expect(describeSim(sim({ simName: null, carrierName: null, phoneNumber: null }))).toBe('SIM 1');
    expect(describeOrigin({ source: 'DEVICE', userName: null }, summary())).toBe(
      'on Xiaomi Redmi Note 12',
    );
    expect(describeOrigin({ source: 'DASHBOARD', userName: 'Test Person' }, summary())).toBe(
      'from the dashboard by Test Person',
    );
  });
});

describe('the Clinic phones section', () => {
  it('lists every phone and shows the first one with its SIMs and AI hours', async () => {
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

    const sim1 = await screen.findByRole('region', { name: 'SIM 1: Jio' });
    expect(within(sim1).getByText('1:00 PM to 2:00 PM')).toBeInTheDocument();
    expect(within(sim1).getByRole('img', { name: 'Mon to Fri' })).toBeInTheDocument();
    expect(within(sim1).getByText('Lunch break')).toBeInTheDocument();
    expect(within(sim1).getByText(/Changed on Xiaomi Redmi Note 12/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'SIM 2: Vi' })).toBeInTheDocument();
    expect(screen.getByText('Forwarding not set up')).toBeInTheDocument();
    expect(screen.getByText(/only after call forwarding is set up and tested/)).toBeInTheDocument();
  });

  it('shows a single phone without a picker, and marks a window that runs past midnight', async () => {
    renderWith(
      <ClinicPhones />,
      owner({
        [DETAIL]: {
          body: detail({
            aiHours: [
              { ...lunch, name: null, daysMask: 127, startMinute: 20 * 60, endMinute: 9 * 60 },
            ],
          }),
        },
      }),
    );

    expect(await screen.findByText('8:00 PM to 9:00 AM')).toBeInTheDocument();
    expect(screen.getByText('Next day')).toBeInTheDocument();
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
    expect(await screen.findByText('Lunch break')).toBeInTheDocument();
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

  it('lists the hours on a SIM through the week, four to a page', async () => {
    const at = (id: string, daysMask: number, startMinute: number): AiHoursView => ({
      ...lunch,
      id: `0193f000-0000-7000-8000-0000000002${id}`,
      name: `Window ${id}`,
      daysMask,
      startMinute,
      endMinute: startMinute + 30,
    });
    renderWith(
      <ClinicPhones />,
      owner({
        [DETAIL]: {
          body: detail({
            aiHours: [
              at('06', 64, 600),
              at('01', 1, 900),
              at('05', 32, 600),
              at('02', 1, 600),
              at('04', 4, 600),
              at('03', 2, 600),
            ],
          }),
        },
      }),
    );

    const sim1 = await screen.findByRole('region', { name: 'SIM 1: Jio' });
    const names = () =>
      within(within(sim1).getByRole('list', { name: 'AI hours on SIM 1' }))
        .getAllByRole('listitem')
        .map((item) => within(item).getByText(/^Window /).textContent);
    expect(names()).toEqual(['Window 02', 'Window 01', 'Window 03', 'Window 04']);
    expect(within(sim1).getByText('1 to 4 of 6')).toBeInTheDocument();

    await userEvent.click(within(sim1).getByRole('button', { name: 'Next AI hours on SIM 1' }));
    expect(names()).toEqual(['Window 05', 'Window 06']);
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

  it('adds AI hours to the SIM it was opened on, with the days and times chosen', async () => {
    const stub = owner({
      [`POST /api/v1/devices/${PHONE_ID}/ai-hours`]: { status: 201, body: lunch },
    });
    renderWith(<ClinicPhones />, stub);

    await userEvent.click(await screen.findByRole('button', { name: 'Add AI hours to SIM 2' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add AI hours' });

    await userEvent.type(within(dialog).getByLabelText('Name (optional)'), 'Evening');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Saturday' }));
    await chooseTime('AI starts answering', 8, 'PM');
    await chooseTime('AI stops answering', 9, 'AM');
    expect(within(dialog).getByText(/8:00 PM to 9:00 AM next day/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save AI hours' }));

    await waitFor(() => {
      expect(writes(stub)).toHaveLength(1);
    });
    expect(writes(stub)[0]).toMatchObject({
      method: 'POST',
      path: `/api/v1/devices/${PHONE_ID}/ai-hours`,
      body: {
        simId: SIM_2,
        name: 'Evening',
        daysMask: 31 | 32,
        startMinute: 20 * 60,
        endMinute: 9 * 60,
        enabled: true,
      },
    });
    expect(await toasts().findByText('AI hours added')).toBeInTheDocument();
  });

  it('refuses a start equal to the end before sending anything', async () => {
    const stub = owner({});
    renderWith(<ClinicPhones />, stub);

    await userEvent.click(await screen.findByRole('button', { name: 'Add AI hours to SIM 1' }));
    await chooseTime('AI starts answering', 1, 'PM');
    await chooseTime('AI stops answering', 1, 'PM');
    await userEvent.click(screen.getByRole('button', { name: 'Save AI hours' }));

    expect(await screen.findByText(/The start and end are the same time/)).toBeInTheDocument();
    expect(writes(stub)).toHaveLength(0);
  });

  it('shows the overlap the server found and keeps the dialog open', async () => {
    renderWith(
      <ClinicPhones />,
      owner({
        [`POST /api/v1/devices/${PHONE_ID}/ai-hours`]: conflict(
          'ai-hours-overlap',
          'These hours overlap "Lunch break" on this SIM.',
        ),
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Add AI hours to SIM 1' }));
    await chooseTime('AI starts answering', 1, 'PM');
    await chooseTime('AI stops answering', 3, 'PM');
    await userEvent.click(screen.getByRole('button', { name: 'Save AI hours' }));

    const dialog = screen.getByRole('dialog', { name: 'Add AI hours' });
    expect(
      await within(dialog).findByText('These hours overlap "Lunch break" on this SIM.'),
    ).toBeInTheDocument();
  });

  it('sends the version an edit was made against', async () => {
    const stub = owner({ [`PATCH ${ITEM}`]: { body: { ...lunch, version: 4 } } });
    renderWith(<ClinicPhones />, stub);

    await userEvent.click(await screen.findByRole('button', { name: /^Edit Mon to Fri/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit AI hours' });
    await userEvent.click(within(dialog).getByRole('switch'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save AI hours' }));

    await waitFor(() => {
      expect(writes(stub)).toHaveLength(1);
    });
    expect(writes(stub)[0]).toMatchObject({
      method: 'PATCH',
      path: ITEM,
      body: { version: 3, enabled: false, daysMask: 31, startMinute: 780, endMinute: 840 },
    });
    expect(writes(stub)[0]?.body).not.toHaveProperty('simId');
  });

  it('closes and says so when the row changed on the phone in the meantime', async () => {
    renderWith(
      <ClinicPhones />,
      owner({
        [`PATCH ${ITEM}`]: conflict(
          'stale-version',
          'These AI hours were changed somewhere else. Reload them and try again.',
        ),
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: /^Edit Mon to Fri/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Save AI hours' }));

    expect(
      await toasts().findByText(
        'These AI hours were changed somewhere else. Reload them and try again.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Edit AI hours' })).not.toBeInTheDocument();
  });

  it('deletes at the version shown, after asking', async () => {
    const stub = owner({ [`DELETE ${ITEM}`]: { status: 204 } });
    renderWith(<ClinicPhones />, stub);

    await userEvent.click(await screen.findByRole('button', { name: /^Delete Mon to Fri/ }));
    expect(writes(stub)).toHaveLength(0);
    const dialog = await screen.findByRole('dialog', { name: 'Delete these AI hours?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(writes(stub)).toHaveLength(1);
    });
    expect(writes(stub)[0]).toMatchObject({ method: 'DELETE', path: `${ITEM}?version=3` });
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
