import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWith, stubClient, toasts, user } from '../../test-support/harness';
import { baseRoutes } from '../../test-support/fixtures';
import { AndroidAppPage } from './AndroidAppPage';

/**
 * The Android download (2026-12-08).
 *
 * The APK is in the private bucket, so the button mints a five-minute link when pressed and
 * follows it. What is worth pinning: nothing is minted just by opening the page, the link the
 * API signed is the one followed, and a failure says why and leaves the button to try again.
 */

const APK_PATH = 'GET /api/v1/devices/android-apk-url';
/** The owner lands on the phones tab, so the download tests open the install tab. */
const INSTALL_TAB = ['/mobile-app?tab=install'];
const SIGNED = 'https://storage.test/clinic-ai/app-debug.apk?X-Amz-Signature=abc';

const signedIn = (routes = baseRoutes) =>
  stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true, routes });

const mintRequests = (stub: ReturnType<typeof signedIn>) =>
  stub.calls.requests.filter((request) => request.path === '/api/v1/devices/android-apk-url');

describe('the Android download', () => {
  it('mints nothing on render, and follows the signed link when the button is pressed', async () => {
    const openLink = vi.fn();
    const stub = signedIn({
      ...baseRoutes,
      [APK_PATH]: { status: 200, body: { url: SIGNED, expiresInSeconds: 300 } },
    });
    renderWith(<AndroidAppPage openLink={openLink} />, stub, INSTALL_TAB);

    const button = await screen.findByRole('button', { name: 'Download Android APK' });
    expect(mintRequests(stub)).toHaveLength(0);

    await userEvent.click(button);

    await waitFor(() => {
      expect(openLink).toHaveBeenCalledWith(SIGNED);
    });
    expect(mintRequests(stub)).toHaveLength(1);
  });

  it('says why in a toast when the link could not be made, and keeps the button', async () => {
    const openLink = vi.fn();
    renderWith(
      <AndroidAppPage openLink={openLink} />,
      signedIn({
        ...baseRoutes,
        [APK_PATH]: {
          status: 403,
          body: {
            type: 'about:blank',
            title: 'Forbidden',
            status: 403,
            detail: 'You do not have permission to do that.',
          },
        },
      }),
      INSTALL_TAB,
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Download Android APK' }));

    expect(await toasts().findByText('You do not have permission to do that.')).toHaveTextContent(
      /^Error:/,
    );
    expect(screen.getByRole('button', { name: 'Download Android APK' })).toBeInTheDocument();
    expect(openLink).not.toHaveBeenCalled();
  });

  it('gives the owner three tabs, opening on the phones, and offers the install tab when there are none', async () => {
    const devices = {
      ...baseRoutes,
      'GET /api/v1/devices': { body: { items: [], nextCursor: null } },
      'GET /api/v1/ai-hours': { body: { timezone: 'Asia/Kolkata', items: [] } },
    };
    renderWith(<AndroidAppPage openLink={vi.fn()} />, signedIn(devices), ['/mobile-app']);

    expect(await screen.findByRole('tab', { name: /Clinic phones/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await screen.findByText('No phone signed in yet')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Clinic phones' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download Android APK' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Install the app' }));

    expect(screen.getByRole('tab', { name: /Install the app/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Download Android APK' })).toBeInTheDocument();

    screen.getByRole('tab', { name: /Install the app/ }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: /Clinic phones/ })).toHaveFocus();
    expect(await screen.findByText('No phone signed in yet')).toBeInTheDocument();

    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'AI hours' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('No AI hours yet')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'AI hours' })).toBeInTheDocument();
  });

  it('shows anyone but the owner only the install content, with no tabs', async () => {
    renderWith(
      <AndroidAppPage openLink={vi.fn()} />,
      stubClient({ user: user('CLINIC_MANAGER'), bootSucceeds: true, routes: baseRoutes }),
      ['/mobile-app?tab=phones'],
    );

    expect(await screen.findByRole('button', { name: 'Download Android APK' })).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Clinic phones' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'AI hours' })).not.toBeInTheDocument();
  });
});
