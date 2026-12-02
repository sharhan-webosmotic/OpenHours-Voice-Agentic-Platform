import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWith, stubClient, user } from '../test-support/harness';
import { baseRoutes } from '../test-support/fixtures';
import { AppRoutes } from './routes';

/**
 * The shell, against the reference the clinic signed off: a six-item sidebar, a header with
 * a search box, today's date, a New Appointment button and the signed-in person.
 *
 * What is asserted is what would quietly decay: the menu growing back to nine, a page
 * vanishing because it left the menu, and the header's controls going missing.
 */

const signedIn = () =>
  stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true, routes: baseRoutes });

describe('the sidebar', () => {
  it('has the seven items, the day’s work first and the clinic’s setup after', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    const menu = await screen.findByRole('navigation', { name: 'Main' });
    const labels = within(menu)
      .getAllByRole('link')
      .map((link) => link.textContent);

    expect(labels).toEqual([
      'Dashboard',
      'Appointments',
      'Patients',
      'AI Call History',
      'Reports',
      'Services',
      'Clinic Settings',
    ]);
  });

  it('still reaches Doctors & Staff by its address, because doctors are managed there', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/staff']);

    /**
     * Out of the menu, not out of the product. Deleting the route to match the reference
     * would delete the only screen a doctor is managed on.
     */
    expect(await screen.findByRole('heading', { name: 'Doctors & Staff' })).toBeInTheDocument();
  });
});

describe('the header', () => {
  it('has a working search box, as drawn (its behaviour is in features/search)', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    const search = await screen.findByLabelText('Search patients, appointments or calls');

    expect(search).toBeEnabled();
    expect(search).toHaveAttribute('placeholder', 'Search patients, appointments or calls…');
  });

  it('is not the patient search, which is on the page and works', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    expect(await screen.findByLabelText('Search patients')).toBeEnabled();
  });

  it('opens the booking form from New Appointment over the current page (2026-11-30)', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    await userEvent.click(await screen.findByRole('button', { name: 'New Appointment' }));

    // The sheet is the shell's: it opens here, and the patients page stays behind it.
    expect(await screen.findByRole('dialog', { name: /Book/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Search patients')).toBeInTheDocument();
  });

  it('keeps Logout in the account card behind the name', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    expect(screen.queryByRole('button', { name: 'Logout' })).not.toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }));

    expect(await screen.findByRole('button', { name: 'Logout' })).toBeInTheDocument();
  });
});
