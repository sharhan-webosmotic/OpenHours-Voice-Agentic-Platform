import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWith, stubClient, user } from '../../test-support/harness';
import { APPOINTMENT_ID, CALL_ID, PATIENT_ID, baseRoutes } from '../../test-support/fixtures';
import { AppRoutes } from '../../app/routes';

/**
 * The top bar's search: patients, appointments and calls at once, landing on the record.
 *
 * The stub ignores the query string, so these assert what was ASKED for (the term reached the
 * right endpoints, and calls only with digits) and what the list then shows.
 */

const signedIn = () =>
  stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true, routes: baseRoutes });

const searchBox = () =>
  screen.findByRole('combobox', { name: 'Search patients, appointments or calls' });

const searched = (stub: ReturnType<typeof signedIn>, path: string): readonly string[] =>
  stub.calls.requests
    .map((request) => request.path)
    .filter((requested) => requested.startsWith(`/api/v1/${path}?`) && requested.includes('q='));

describe('the top bar search', () => {
  it('searches patients and appointments by name, and leaves calls out without digits', async () => {
    const stub = signedIn();
    renderWith(<AppRoutes />, stub, ['/patients']);

    await userEvent.type(await searchBox(), 'Test');

    const results = await screen.findByRole('listbox', { name: 'Search results' });
    const patients = within(results).getByRole('group', { name: 'Patients' });
    expect(
      await within(patients).findByRole('option', { name: /Test Patient One/ }),
    ).toBeInTheDocument();
    expect(within(results).getByRole('group', { name: 'Appointments' })).toBeInTheDocument();
    expect(within(results).queryByRole('group', { name: 'Calls' })).not.toBeInTheDocument();
    expect(within(results).getByText(/at least two digits/)).toBeInTheDocument();

    expect(searched(stub, 'patients').some((path) => path.includes('q=Test'))).toBe(true);
    expect(searched(stub, 'appointments').some((path) => path.includes('q=Test'))).toBe(true);
    expect(searched(stub, 'calls')).toEqual([]);
  });

  it('searches calls as well when the term has digits', async () => {
    const stub = signedIn();
    renderWith(<AppRoutes />, stub, ['/patients']);

    await userEvent.type(await searchBox(), '98765');

    const results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(await within(results).findByRole('group', { name: 'Calls' })).toBeInTheDocument();
    await waitFor(() => {
      expect(searched(stub, 'calls').some((path) => path.includes('q=98765'))).toBe(true);
    });
  });

  it('does not search on a single character', async () => {
    const stub = signedIn();
    renderWith(<AppRoutes />, stub, ['/patients']);

    await userEvent.type(await searchBox(), 'T');

    // Longer than the debounce, so a search would have gone out by now.
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(screen.queryByRole('listbox', { name: 'Search results' })).not.toBeInTheDocument();
    expect(searched(stub, 'patients')).toEqual([]);
  });

  it('opens the patient profile from a result with the keyboard', async () => {
    const stub = signedIn();
    renderWith(<AppRoutes />, stub, ['/appointments']);

    const box = await searchBox();
    await userEvent.type(box, 'Test');
    const results = await screen.findByRole('listbox', { name: 'Search results' });
    const patients = within(results).getByRole('group', { name: 'Patients' });
    await within(patients).findByRole('option', { name: /Test Patient One/ });

    // The first result is active, and Patients is the first group.
    await userEvent.keyboard('{Enter}');

    await waitFor(() => {
      expect(stub.calls.requests.map((request) => request.path)).toContain(
        `/api/v1/patients/${PATIENT_ID}`,
      );
    });
    expect(screen.queryByRole('listbox', { name: 'Search results' })).not.toBeInTheDocument();
    expect(box).toHaveValue('');
  });

  it('focuses from anywhere with Ctrl+K', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);
    const box = await searchBox();

    await userEvent.keyboard('{Control>}k{/Control}');

    expect(box).toHaveFocus();
  });
});

describe('the search on screens below 1280 pixels', () => {
  it('opens from the search button with the field focused, and closes again', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    await userEvent.click(await screen.findByRole('button', { name: 'Open search' }));

    expect(await searchBox()).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Open search' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Close search' }));

    expect(screen.getByRole('button', { name: 'Open search' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close search' })).not.toBeInTheDocument();
  });

  it('closes the list on the first Escape and the search on the second', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    await userEvent.click(await screen.findByRole('button', { name: 'Open search' }));
    await userEvent.type(await searchBox(), 'Test');
    expect(await screen.findByRole('listbox', { name: 'Search results' })).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Search results' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close search' })).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Open search' })).toBeInTheDocument();
    expect(await searchBox()).toHaveValue('');
  });

  it('opens with Ctrl+K as well', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);
    await screen.findByRole('button', { name: 'Open search' });

    await userEvent.keyboard('{Control>}k{/Control}');

    expect(await screen.findByRole('button', { name: 'Close search' })).toBeInTheDocument();
    expect(await searchBox()).toHaveFocus();
  });
});

describe('opening a record by its address', () => {
  it('opens an appointment from ?open=', async () => {
    const stub = signedIn();
    renderWith(<AppRoutes />, stub, [`/appointments?open=${APPOINTMENT_ID}`]);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(stub.calls.requests.map((request) => request.path)).toContain(
      `/api/v1/appointments/${APPOINTMENT_ID}`,
    );
  });

  it('opens a call from ?open=', async () => {
    const stub = signedIn();
    renderWith(<AppRoutes />, stub, [`/calls?open=${CALL_ID}`]);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(stub.calls.requests.map((request) => request.path)).toContain(
      `/api/v1/calls/${CALL_ID}`,
    );
  });

  it('says so when the linked appointment cannot be found', async () => {
    const missing = '0199ff00-0000-7000-8000-0000000fffff';
    const stub = stubClient({
      user: user('CLINIC_OWNER'),
      bootSucceeds: true,
      routes: {
        ...baseRoutes,
        [`GET /api/v1/appointments/${missing}`]: {
          status: 404,
          body: { type: 'about:blank', title: 'Not Found', status: 404, detail: 'Not found.' },
        },
      },
    });
    renderWith(<AppRoutes />, stub, [`/appointments?open=${missing}`]);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
