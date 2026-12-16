import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AiHoursView, DeviceSim, DeviceSummary } from '@clinicai/api-client';
import { renderWith, stubClient, toasts, user } from '../../test-support/harness';
import { baseRoutes } from '../../test-support/fixtures';
import { ClinicAiHours } from './ClinicAiHours';
import { describeDays, describeWindow, fromClock, runsPastMidnight, toClock } from './aiHours';

/**
 * The AI hours tab of the Mobile App page (D-041): the one set of hours every SIM of every
 * signed-in phone follows, set only here. What is worth pinning: the days and times read the
 * way the phone shows them, the list reads through the week and pages, every write sends the
 * version it was made against, a change made meanwhile is not overwritten, and deleting asks.
 */

// Synthetic, like every value in these fixtures.
const HOURS_ID = '0193f000-0000-7000-8000-000000000021';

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
  updatedBy: 'Other Person',
  createdAt: '2026-12-01T05:00:00.000Z',
  updatedAt: '2026-12-02T05:00:00.000Z',
};

const sim = (slot: number, removed = false): DeviceSim => ({
  id: `0193f000-0000-7000-8000-00000000001${String(slot)}`,
  slot,
  simName: null,
  carrierName: 'Jio',
  phoneNumber: null,
  forwardingStatus: 'VERIFIED',
  verifiedAt: '2026-12-01T05:00:00.000Z',
  removed,
  updatedAt: '2026-12-01T05:00:00.000Z',
});

const phone = (id: string, signedIn: boolean, sims: readonly DeviceSim[]): DeviceSummary => ({
  id,
  label: 'Reception phone',
  manufacturer: 'Xiaomi',
  model: 'Redmi Note 12',
  androidVersion: '14',
  appVersion: '1.0.0',
  signedIn,
  signedInBy: 'Test Person',
  signedInAt: '2026-12-01T04:00:00.000Z',
  lastSeenAt: '2026-12-09T04:00:00.000Z',
  createdAt: '2026-12-01T04:00:00.000Z',
  callRouting: 'AI_HOURS',
  callRoutingUpdatedAt: null,
  sims,
});

const HOURS = 'GET /api/v1/ai-hours';
const ITEM = `/api/v1/ai-hours/${HOURS_ID}`;

const hours = (items: readonly AiHoursView[]) => ({ body: { timezone: 'Asia/Kolkata', items } });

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
      'GET /api/v1/devices': {
        body: {
          items: [
            phone('0193f000-0000-7000-8000-000000000001', true, [sim(1), sim(2), sim(3, true)]),
            phone('0193f000-0000-7000-8000-000000000002', true, [sim(1)]),
            phone('0193f000-0000-7000-8000-000000000003', false, [sim(1)]),
          ],
          nextCursor: null,
        },
      },
      [HOURS]: hours([lunch]),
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
});

describe('the AI hours tab', () => {
  it('lists the clinic’s hours, who set them, and how many phones and SIMs follow them', async () => {
    renderWith(<ClinicAiHours />, owner({}));

    const list = await screen.findByRole('list', { name: 'AI hours' });
    expect(within(list).getByText('1:00 PM to 2:00 PM')).toBeInTheDocument();
    expect(within(list).getByRole('img', { name: 'Mon to Fri' })).toBeInTheDocument();
    expect(within(list).getByText('Lunch break')).toBeInTheDocument();
    expect(within(list).getByText(/Changed by Other Person/)).toBeInTheDocument();
    // Two signed-in phones with three SIMs still in them. The signed-out phone and the removed
    // SIM follow nothing.
    expect(await screen.findByText('Followed by 2 signed-in phones, 3 SIMs')).toBeInTheDocument();
  });

  it('reads through the week, six to a page', async () => {
    const at = (id: string, daysMask: number, startMinute: number): AiHoursView => ({
      ...lunch,
      id: `0193f000-0000-7000-8000-0000000002${id}`,
      name: `Window ${id}`,
      daysMask,
      startMinute,
      endMinute: startMinute + 30,
    });
    renderWith(
      <ClinicAiHours />,
      owner({
        [HOURS]: hours([
          at('07', 64, 900),
          at('06', 64, 600),
          at('01', 1, 900),
          at('05', 32, 600),
          at('02', 1, 600),
          at('04', 4, 600),
          at('03', 2, 600),
        ]),
      }),
    );

    const names = () =>
      within(screen.getByRole('list', { name: 'AI hours' }))
        .getAllByRole('listitem')
        .map((item) => within(item).getByText(/^Window /).textContent);
    await screen.findByRole('list', { name: 'AI hours' });
    expect(names()).toEqual([
      'Window 02',
      'Window 01',
      'Window 03',
      'Window 04',
      'Window 05',
      'Window 06',
    ]);
    expect(screen.getByText('1 to 6 of 7')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Next AI hours' }));
    expect(names()).toEqual(['Window 07']);
  });

  it('says what happens with no hours, and offers to add some', async () => {
    renderWith(<ClinicAiHours />, owner({ [HOURS]: hours([]) }));

    expect(await screen.findByText('No AI hours yet')).toBeInTheDocument();
    expect(screen.getByText(/rings at reception for every call/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add AI hours' })).toBeInTheDocument();
  });

  it('offers a retry when the hours could not be loaded', async () => {
    renderWith(
      <ClinicAiHours />,
      owner({
        [HOURS]: {
          status: 500,
          body: { type: 'about:blank', title: 'Error', status: 500, detail: 'Something failed.' },
        },
      }),
    );

    expect(await screen.findByText('Something failed.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('adds hours for every phone, with the days and times chosen', async () => {
    const stub = owner({ 'POST /api/v1/ai-hours': { status: 201, body: lunch } });
    renderWith(<ClinicAiHours />, stub);

    await userEvent.click(await screen.findByRole('button', { name: 'Add AI hours' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add AI hours' });
    expect(within(dialog).queryByLabelText('SIM')).not.toBeInTheDocument();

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
      path: '/api/v1/ai-hours',
      body: {
        name: 'Evening',
        daysMask: 31 | 32,
        startMinute: 20 * 60,
        endMinute: 9 * 60,
        enabled: true,
        allPhones: true,
        phoneIds: [],
      },
    });
    expect(await toasts().findByText('AI hours added')).toBeInTheDocument();
  });

  it('adds hours for the phones chosen, signed-out phones listed and marked', async () => {
    const stub = owner({ 'POST /api/v1/ai-hours': { status: 201, body: lunch } });
    renderWith(<ClinicAiHours />, stub);

    await userEvent.click(await screen.findByRole('button', { name: 'Add AI hours' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add AI hours' });
    expect(within(dialog).getByRole('radio', { name: /All phones/ })).toBeChecked();
    expect(within(dialog).queryByRole('list', { name: 'Phones for these hours' })).toBeNull();

    await userEvent.click(within(dialog).getByRole('radio', { name: /Chosen phones/ }));
    const phones = await within(dialog).findByRole('list', { name: 'Phones for these hours' });
    expect(within(phones).getAllByRole('listitem')).toHaveLength(3);
    expect(within(phones).getByText('Signed out')).toBeInTheDocument();
    const toggles = within(phones).getAllByRole('switch', { name: /Use these hours on/ });
    await userEvent.click(toggles[1]!);

    await chooseTime('AI starts answering', 1, 'PM');
    await chooseTime('AI stops answering', 2, 'PM');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save AI hours' }));

    await waitFor(() => {
      expect(writes(stub)).toHaveLength(1);
    });
    expect(writes(stub)[0]).toMatchObject({
      body: { allPhones: false, phoneIds: ['0193f000-0000-7000-8000-000000000002'] },
    });
  });

  it('refuses chosen phones with none chosen before sending anything', async () => {
    const stub = owner({});
    renderWith(<ClinicAiHours />, stub);

    await userEvent.click(await screen.findByRole('button', { name: 'Add AI hours' }));
    await userEvent.click(screen.getByRole('radio', { name: /Chosen phones/ }));
    await chooseTime('AI starts answering', 1, 'PM');
    await chooseTime('AI stops answering', 2, 'PM');
    await userEvent.click(screen.getByRole('button', { name: 'Save AI hours' }));

    expect(
      await screen.findByText('Choose at least one phone, or choose all phones.'),
    ).toBeInTheDocument();
    expect(writes(stub)).toHaveLength(0);
  });

  it('says which phones each entry is for, and opens an edit on the phones chosen', async () => {
    const chosen: AiHoursView = {
      ...lunch,
      allPhones: false,
      phones: [
        { id: '0193f000-0000-7000-8000-000000000001', label: 'Reception' },
        { id: '0193f000-0000-7000-8000-000000000002', label: 'Lab desk' },
        { id: '0193f000-0000-7000-8000-000000000003', label: 'Store' },
      ],
    };
    renderWith(<ClinicAiHours />, owner({ [HOURS]: hours([chosen]) }));

    expect(await screen.findByText('Reception, Lab desk and 1 more')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Edit Mon to Fri/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit AI hours' });
    expect(within(dialog).getByRole('radio', { name: /Chosen phones/ })).toBeChecked();
    const phones = await within(dialog).findByRole('list', { name: 'Phones for these hours' });
    expect(
      within(phones)
        .getAllByRole('switch')
        .map((toggle) => (toggle as HTMLInputElement).checked),
    ).toEqual([true, true, true]);
  });

  it('refuses a start equal to the end before sending anything', async () => {
    const stub = owner({});
    renderWith(<ClinicAiHours />, stub);

    await userEvent.click(await screen.findByRole('button', { name: 'Add AI hours' }));
    await chooseTime('AI starts answering', 1, 'PM');
    await chooseTime('AI stops answering', 1, 'PM');
    await userEvent.click(screen.getByRole('button', { name: 'Save AI hours' }));

    expect(await screen.findByText(/The start and end are the same time/)).toBeInTheDocument();
    expect(writes(stub)).toHaveLength(0);
  });

  it('shows the overlap the server found and keeps the dialog open', async () => {
    renderWith(
      <ClinicAiHours />,
      owner({
        'POST /api/v1/ai-hours': conflict('ai-hours-overlap', 'These hours overlap "Lunch break".'),
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Add AI hours' }));
    await chooseTime('AI starts answering', 1, 'PM');
    await chooseTime('AI stops answering', 3, 'PM');
    await userEvent.click(screen.getByRole('button', { name: 'Save AI hours' }));

    const dialog = screen.getByRole('dialog', { name: 'Add AI hours' });
    expect(
      await within(dialog).findByText('These hours overlap "Lunch break".'),
    ).toBeInTheDocument();
  });

  it('sends the version an edit was made against', async () => {
    const stub = owner({ [`PATCH ${ITEM}`]: { body: { ...lunch, version: 4 } } });
    renderWith(<ClinicAiHours />, stub);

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
  });

  it('closes and says so when the hours were changed by someone else in the meantime', async () => {
    renderWith(
      <ClinicAiHours />,
      owner({
        [`PATCH ${ITEM}`]: conflict(
          'stale-version',
          'These AI hours were changed by someone else. Reload them and try again.',
        ),
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: /^Edit Mon to Fri/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Save AI hours' }));

    expect(
      await toasts().findByText(
        'These AI hours were changed by someone else. Reload them and try again.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Edit AI hours' })).not.toBeInTheDocument();
  });

  it('deletes at the version shown, after asking, and says every phone loses them', async () => {
    const stub = owner({ [`DELETE ${ITEM}`]: { status: 204 } });
    renderWith(<ClinicAiHours />, stub);

    await userEvent.click(await screen.findByRole('button', { name: /^Delete Mon to Fri/ }));
    expect(writes(stub)).toHaveLength(0);
    const dialog = await screen.findByRole('dialog', { name: 'Delete these AI hours?' });
    expect(within(dialog).getByText(/removed from every clinic phone/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(writes(stub)).toHaveLength(1);
    });
    expect(writes(stub)[0]).toMatchObject({ method: 'DELETE', path: `${ITEM}?version=3` });
  });
});

describe('how each phone answers', () => {
  const SECOND = '0193f000-0000-7000-8000-000000000002';

  it('shows each phone’s routing, signed-out phones too, and saves a new one at once', async () => {
    const stub = owner({
      [`PUT /api/v1/devices/${SECOND}/call-routing`]: {
        body: { ...phone(SECOND, true, [sim(1)]), callRouting: 'ALWAYS_AI' },
      },
    });
    renderWith(<ClinicAiHours />, stub);

    const groups = await screen.findAllByRole('radiogroup', {
      name: 'How Reception phone answers calls',
    });
    expect(groups).toHaveLength(3);
    const phones = screen.getByRole('list', { name: 'Phones' });
    expect(within(phones).getByText('Signed out')).toBeInTheDocument();
    for (const group of groups) {
      expect(within(group).getByRole('radio', { name: 'AI hours' })).toBeChecked();
    }

    await userEvent.click(
      within(groups[1] as HTMLElement).getByRole('radio', { name: 'Always AI' }),
    );

    await waitFor(() => {
      expect(writes(stub)).toHaveLength(1);
    });
    expect(writes(stub)[0]).toMatchObject({
      method: 'PUT',
      path: `/api/v1/devices/${SECOND}/call-routing`,
      body: { callRouting: 'ALWAYS_AI' },
    });
    expect(await toasts().findByText('Reception phone: Always AI')).toBeInTheDocument();
  });

  it('says what the phones do when none has signed in yet', async () => {
    renderWith(
      <ClinicAiHours />,
      owner({ 'GET /api/v1/devices': { body: { items: [], nextCursor: null } } }),
    );

    expect(
      await screen.findByText(/Each phone follows the AI hours until you choose otherwise/),
    ).toBeInTheDocument();
  });
});
