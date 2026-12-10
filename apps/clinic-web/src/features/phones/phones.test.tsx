import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AiHoursView, DeviceDetail, DeviceSim, DeviceSummary } from '@clinicai/api-client';
import { renderWith, stubClient, toasts, user } from '../../test-support/harness';
import { baseRoutes } from '../../test-support/fixtures';
import { PhonesPage } from './PhonesPage';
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
 * The Phones screen (D-034): the clinic's CallFlow phones and the AI hours on each SIM, the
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

describe('the Phones screen', () => {
  it('lists every phone and shows the first one with its SIMs and AI hours', async () => {
    renderWith(
      <PhonesPage />,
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

    expect(await screen.findByText('Mon to Fri, 1:00 PM to 2:00 PM')).toBeInTheDocument();
    expect(screen.getByText('Lunch break')).toBeInTheDocument();
    expect(screen.getByText(/Changed on Xiaomi Redmi Note 12/)).toBeInTheDocument();
    expect(screen.getByText('SIM 2 · Vi')).toBeInTheDocument();
    expect(screen.getByText('Forwarding not set up')).toBeInTheDocument();
    expect(screen.getByText(/only after call forwarding is set up and tested/)).toBeInTheDocument();
  });

  it('says how to add a phone when none has signed in', async () => {
    renderWith(<PhonesPage />, owner({ [LIST]: { body: { items: [], nextCursor: null } } }));

    expect(await screen.findByText('No phone signed in yet')).toBeInTheDocument();
  });

  it('offers a retry when the phones could not be loaded', async () => {
    renderWith(
      <PhonesPage />,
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
    renderWith(<PhonesPage />, stub);

    const addButtons = await screen.findAllByRole('button', { name: 'Add AI hours' });
    await userEvent.click(addButtons[1] ?? addButtons[0]!);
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
    renderWith(<PhonesPage />, stub);

    const addButtons = await screen.findAllByRole('button', { name: 'Add AI hours' });
    await userEvent.click(addButtons[0]!);
    await chooseTime('AI starts answering', 1, 'PM');
    await chooseTime('AI stops answering', 1, 'PM');
    await userEvent.click(screen.getByRole('button', { name: 'Save AI hours' }));

    expect(await screen.findByText(/The start and end are the same time/)).toBeInTheDocument();
    expect(writes(stub)).toHaveLength(0);
  });

  it('shows the overlap the server found and keeps the dialog open', async () => {
    renderWith(
      <PhonesPage />,
      owner({
        [`POST /api/v1/devices/${PHONE_ID}/ai-hours`]: conflict(
          'ai-hours-overlap',
          'These hours overlap "Lunch break" on this SIM.',
        ),
      }),
    );

    const addButtons = await screen.findAllByRole('button', { name: 'Add AI hours' });
    await userEvent.click(addButtons[0]!);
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
    renderWith(<PhonesPage />, stub);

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
      <PhonesPage />,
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
    renderWith(<PhonesPage />, stub);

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
    renderWith(<PhonesPage />, stub);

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
      <PhonesPage />,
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
