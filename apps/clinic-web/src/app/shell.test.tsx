import { afterEach, describe, expect, it, vi } from 'vitest';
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
  it('lists the day’s work first and the clinic’s setup after', async () => {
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
      'Mobile App',
      'Activity log',
    ]);
  });

  it('shows the Activity log to the clinic owner alone', async () => {
    renderWith(
      <AppRoutes />,
      stubClient({ user: user('CLINIC_MANAGER'), bootSucceeds: true, routes: baseRoutes }),
      ['/appointments'],
    );

    const menu = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(menu).getByRole('link', { name: 'Appointments' })).toBeInTheDocument();
    expect(within(menu).queryByRole('link', { name: 'Activity log' })).not.toBeInTheDocument();
  });

  it('still reaches Doctors & Staff by its address, because doctors are managed there', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/staff']);

    /**
     * Out of the menu, not out of the product. Deleting the route to match the reference
     * would delete the only screen a doctor is managed on.
     */
    expect(await screen.findByRole('heading', { name: 'Doctors & Staff' })).toBeInTheDocument();
  });

  it('opens the Android app setup page from the clinic menu', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    await userEvent.click(await screen.findByRole('link', { name: 'Mobile App' }));
    // The owner lands on the Clinic phones tab, and the install steps are one tab away.
    await userEvent.click(await screen.findByRole('tab', { name: /Install the app/ }));

    expect(
      await screen.findByRole('heading', { name: 'ClinicAI for Android' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Install and set up' })).toBeInTheDocument();
  });
});

describe('the sidebar toggle', () => {
  it('starts as a rail, with a control that says it expands the sidebar', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    const toggle = await screen.findByRole('button', { name: 'Expand sidebar' });

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'app-sidebar');
    expect(screen.queryByText('Clinic')).not.toBeInTheDocument();
  });

  it('is a rail whose links keep their names, that opens and collapses again', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    const expand = await screen.findByRole('button', { name: 'Expand sidebar' });

    const menu = screen.getByRole('navigation', { name: 'Main' });
    expect(within(menu).getByRole('link', { name: 'Appointments' })).toHaveAttribute(
      'title',
      'Appointments',
    );
    expect(within(menu).getAllByRole('link')).toHaveLength(9);

    await userEvent.click(expand);

    const collapse = screen.getByRole('button', { name: 'Collapse sidebar' });
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    // Inside the menu: the logo beside it also reads "Clinic".
    expect(within(menu).getByText('Clinic')).toBeVisible();
    // The first group has no heading (2026-12-16): only the setup group is named.
    expect(screen.queryByText('Workspace')).not.toBeInTheDocument();

    await userEvent.click(collapse);

    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
  });

  it('stays open while moving between pages once opened', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    await userEvent.click(await screen.findByRole('button', { name: 'Expand sidebar' }));
    await userEvent.click(screen.getByRole('link', { name: 'Services' }));

    expect(await screen.findByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument();
  });

  it('writes nothing to browser storage (D-002 keeps it empty)', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    await userEvent.click(await screen.findByRole('button', { name: 'Expand sidebar' }));

    expect(window.localStorage).toHaveLength(0);
    expect(window.sessionStorage).toHaveLength(0);
  });
});

describe('the sidebar on a tablet, 1024 to 1279px wide (2026-12-15)', () => {
  /** jsdom has no media queries: this answers the tablet query as a window of `width` would. */
  const windowOf = (width: number) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 1024px') && width >= 1024 && width < 1280,
      media: query,
    }));
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens over the page, so the page keeps its width', async () => {
    windowOf(1032);
    const { container } = renderWith(<AppRoutes />, signedIn(), ['/patients']);

    await userEvent.click(await screen.findByRole('button', { name: 'Expand sidebar' }));

    // Tailwind is not applied in jsdom, so the classes are what can be checked.
    const layout = container.querySelector('.min-h-screen');
    expect(layout?.className).toContain('lg:grid-cols-[76px_minmax(0,1fr)]');
    expect(layout?.className).not.toMatch(/(^|\s)lg:grid-cols-\[252px/);
    expect(layout?.className).toContain('xl:grid-cols-[252px_minmax(0,1fr)]');
    expect(document.getElementById('app-sidebar')?.className).toContain('lg:max-xl:fixed');
  });

  it('closes from the backdrop', async () => {
    windowOf(1032);
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    await userEvent.click(await screen.findByRole('button', { name: 'Expand sidebar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Collapse the menu' }));

    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Collapse the menu' })).not.toBeInTheDocument();
  });

  it('closes on Escape, and after choosing a page so the page is not hidden', async () => {
    windowOf(1032);
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    await userEvent.click(await screen.findByRole('button', { name: 'Expand sidebar' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    await userEvent.click(screen.getByRole('link', { name: 'Services' }));
    expect(await screen.findByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
  });

  it('stays beside the page from 1280px, where Escape leaves it open', async () => {
    windowOf(1280);
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    await userEvent.click(await screen.findByRole('button', { name: 'Expand sidebar' }));
    await userEvent.keyboard('{Escape}');

    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument();
  });
});

describe('the menu drawer on small screens', () => {
  it('opens from the menu button and moves focus into the drawer', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    const open = await screen.findByRole('button', { name: 'Open menu' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    expect(open).toHaveAttribute('aria-controls', 'app-sidebar');

    await userEvent.click(open);

    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveFocus();
  });

  it('closes on Escape and gives focus back to the menu button', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    const open = await screen.findByRole('button', { name: 'Open menu' });
    await userEvent.click(open);
    await userEvent.keyboard('{Escape}');

    expect(open).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Close menu' })).not.toBeInTheDocument();
    expect(open).toHaveFocus();
  });

  it('closes from the backdrop', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    const open = await screen.findByRole('button', { name: 'Open menu' });
    await userEvent.click(open);
    await userEvent.click(screen.getByRole('button', { name: 'Close the menu' }));

    expect(open).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes when a page is chosen, and lands on that page', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    const open = await screen.findByRole('button', { name: 'Open menu' });
    await userEvent.click(open);
    await userEvent.click(screen.getByRole('link', { name: 'Services' }));

    expect(open).toHaveAttribute('aria-expanded', 'false');
    expect(await screen.findByRole('heading', { name: 'Services' })).toBeInTheDocument();
  });

  it('shows the full menu with its labels even when the desktop sidebar is collapsed', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    expect(await screen.findByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
    expect(screen.queryByText('Clinic')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Open menu' }));

    // Inside the menu: the logo beside it also reads "Clinic".
    expect(
      within(screen.getByRole('navigation', { name: 'Main' })).getByText('Clinic'),
    ).toBeVisible();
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

  it('offers Logout in the account card and lets an outside click reach the page', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);

    expect(screen.queryByRole('button', { name: 'Logout' })).not.toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }));

    const account = await screen.findByRole('dialog', { name: 'Account' });
    expect(within(account).queryByText('View profile')).not.toBeInTheDocument();
    expect(within(account).getByRole('button', { name: 'Logout' })).toBeInTheDocument();

    const search = screen.getByLabelText('Search patients');
    await userEvent.click(search);
    expect(screen.queryByRole('dialog', { name: 'Account' })).not.toBeInTheDocument();
    expect(search).toHaveFocus();
  });

  it('dismisses the account card with Escape and returns focus to its trigger', async () => {
    renderWith(<AppRoutes />, signedIn(), ['/patients']);
    const trigger = await screen.findByRole('button', { name: 'Account menu' });

    await userEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Account' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');

    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });
});
