import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, type ClinicDetailView } from '@clinicai/api-client';
import { AppRoutes } from '../../../app/routes';
import { CLINIC_ID, detail } from '../../../test-support/clinics';
import { installClipboard } from '../../../test-support/clipboard';
import { renderWith, stubClient, user } from '../../../test-support/harness';

/** The clinic's agent: its connection to Sarvam, the two secrets, and the master prompt. */

const get = vi.fn();
const saveSarvamMapping = vi.fn();
const previewPrompt = vi.fn();

vi.mock('../../../lib/clinicsApi', () => ({
  clinicsApi: {
    get: (...args: unknown[]) => get(...args) as Promise<ClinicDetailView>,
    users: () => Promise.resolve({ items: [] }),
    saveSarvamMapping: (...args: unknown[]) => saveSarvamMapping(...args) as Promise<unknown>,
    previewPrompt: (...args: unknown[]) => previewPrompt(...args) as Promise<unknown>,
  },
}));

const asSuperAdmin = () => stubClient({ user: user('SUPER_ADMIN'), bootSucceeds: true });

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue(detail());
});

describe('the Sarvam tool secret', () => {
  it('shows the generated secret once, with a warning that it cannot be shown again', async () => {
    saveSarvamMapping.mockResolvedValue({ toolSecret: 'tool-secret-value-shown-once' });

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/agent`]);
    await screen.findByRole('heading', { name: 'Connection' });

    await userEvent.type(screen.getByLabelText('Sarvam app id'), 'app_123');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('tool-secret-value-shown-once')).toBeInTheDocument();
    expect(screen.getByText(/It is shown once/)).toBeInTheDocument();
    // Saved without asking to regenerate: a first save mints one, and an ordinary save
    // must not.
    expect(saveSarvamMapping).toHaveBeenCalledWith(CLINIC_ID, expect.anything(), {});
  });

  const mappedClinic = () =>
    detail({
      sarvamMapping: {
        sarvamAppId: 'app_123',
        sarvamAppVersion: '1',
        sarvamDeploymentId: 'dep_123',
        sarvamConnectionId: 'conn_123',
        agentPhone: '+919000000001',
        promptVersion: 'v0-placeholder',
        toolSecretSet: true,
        toolSecretSetAt: '2026-10-03T00:00:00.000Z',
        webhookSecretSet: true,
        webhookSecretSetAt: '2026-10-03T00:00:00.000Z',
      },
    });

  it('asks before regenerating the tool secret, and says it leaves the webhook alone', async () => {
    get.mockResolvedValue(mappedClinic());

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/agent`]);
    await screen.findByRole('heading', { name: 'Connection' });

    await userEvent.click(screen.getByRole('button', { name: 'Replace the tool secret' }));

    // Nothing is sent on the first click: the warning names the consequence first.
    expect(saveSarvamMapping).not.toHaveBeenCalled();
    expect(screen.getByText(/cannot check availability, book/i)).toBeInTheDocument();
    expect(screen.getByText(/The webhook secret is not changed/i)).toBeInTheDocument();

    saveSarvamMapping.mockResolvedValue({ toolSecret: 'a-new-secret' });
    await userEvent.click(screen.getByRole('button', { name: 'Replace it' }));

    await waitFor(() => {
      expect(saveSarvamMapping).toHaveBeenCalledWith(CLINIC_ID, expect.anything(), {
        toolSecret: true,
      });
    });

    expect(await screen.findByText('a-new-secret')).toBeInTheDocument();
  });

  it('asks before regenerating the webhook secret, and says it leaves the tool secret alone', async () => {
    get.mockResolvedValue(mappedClinic());

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/agent`]);
    await screen.findByRole('heading', { name: 'Connection' });

    await userEvent.click(screen.getByRole('button', { name: 'Replace the webhook secret' }));

    expect(saveSarvamMapping).not.toHaveBeenCalled();
    expect(screen.getByText(/Calls stop reaching this clinic/i)).toBeInTheDocument();
    expect(screen.getByText(/The tool secret is not changed/i)).toBeInTheDocument();

    saveSarvamMapping.mockResolvedValue({ webhookSecret: 'a-new-webhook-secret' });
    await userEvent.click(screen.getByRole('button', { name: 'Replace it' }));

    await waitFor(() => {
      expect(saveSarvamMapping).toHaveBeenCalledWith(CLINIC_ID, expect.anything(), {
        webhookSecret: true,
      });
    });

    expect(await screen.findByText('a-new-webhook-secret')).toBeInTheDocument();
  });

  it('stops showing an issued secret once the mapping is saved again', async () => {
    get.mockResolvedValue(mappedClinic());

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/agent`]);
    await screen.findByRole('heading', { name: 'Connection' });

    saveSarvamMapping.mockResolvedValueOnce({ webhookSecret: 'shown-once-webhook-secret' });
    await userEvent.click(screen.getByRole('button', { name: 'Replace the webhook secret' }));
    await userEvent.click(screen.getByRole('button', { name: 'Replace it' }));
    expect(await screen.findByText('shown-once-webhook-secret')).toBeInTheDocument();

    saveSarvamMapping.mockResolvedValueOnce({});
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(screen.queryByText('shown-once-webhook-secret')).not.toBeInTheDocument();
    });
  });

  it('never shows a secret for a mapping that already has one', async () => {
    get.mockResolvedValue(
      detail({
        sarvamMapping: {
          sarvamAppId: 'app_123',
          sarvamAppVersion: null,
          sarvamDeploymentId: null,
          sarvamConnectionId: null,
          agentPhone: null,
          promptVersion: 'v0-placeholder',
          toolSecretSet: true,
          toolSecretSetAt: '2026-10-03T00:00:00.000Z',
          webhookSecretSet: true,
          webhookSecretSetAt: '2026-10-03T00:00:00.000Z',
        },
      }),
    );

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/agent`]);
    await screen.findByRole('heading', { name: 'Connection' });

    // Only that one exists and when it was set. The value is unrecoverable by design.
    expect(screen.getByText(/Neither secret can be shown again/)).toBeInTheDocument();
  });
});

describe('the webhook secret on the clinic page', () => {
  const mapping = {
    sarvamAppId: 'app_123',
    sarvamAppVersion: '1',
    sarvamDeploymentId: 'dep_123',
    sarvamConnectionId: 'conn_123',
    agentPhone: '+919000000001',
    promptVersion: 'v0-placeholder',
    toolSecretSet: true,
    toolSecretSetAt: '2026-10-03T00:00:00.000Z',
  };

  it('says when it was set', async () => {
    get.mockResolvedValue(
      detail({
        sarvamMapping: {
          ...mapping,
          webhookSecretSet: true,
          webhookSecretSetAt: '2026-10-04T00:00:00.000Z',
        },
      }),
    );

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/agent`]);

    expect(await screen.findByText(/^Set on 4 Oct/)).toBeInTheDocument();
  });

  it('tells an older clinic it has none, and that saving makes one without touching the tool secret', async () => {
    get.mockResolvedValue(
      detail({ sarvamMapping: { ...mapping, webhookSecretSet: false, webhookSecretSetAt: null } }),
    );

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/agent`]);

    expect(
      await screen.findByText(/before webhook secrets existed.*leaves the tool secret alone/),
    ).toBeInTheDocument();
  });
});

describe('the prompt preview', () => {
  const preview = {
    version: 'v0-placeholder',
    approved: false,
    versionRecorded: false,
    text: 'You are the receptionist answering the telephone for Sunrise Dental.',
    readiness: {
      ready: false,
      satisfiedCount: 3,
      totalCount: 21,
      incompleteSections: ['hours'],
      missing: [
        {
          key: 'hours.collected',
          section: 'hours',
          label: 'Opening hours asked about for all seven weekdays',
        },
      ],
    },
  };

  it('renders only when asked, because every render is an audited read', async () => {
    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/prompt`]);
    await screen.findByRole('heading', { name: 'Master prompt' });

    expect(previewPrompt).not.toHaveBeenCalled();
  });

  it('shows the text, the version, the default-version note and what is missing, and copies', async () => {
    const writeText = installClipboard();
    previewPrompt.mockResolvedValue(preview);

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/prompt`]);
    await userEvent.click(await screen.findByRole('button', { name: 'Show the prompt' }));

    const text = await screen.findByLabelText('Rendered master prompt');
    expect(text).toHaveTextContent(preview.text);
    expect(screen.getByText('v0-placeholder')).toBeInTheDocument();
    expect(screen.getByText(/Placeholder wording, not for real callers/)).toBeInTheDocument();
    expect(screen.getByText(/No version is recorded for this clinic yet/)).toBeInTheDocument();
    expect(
      screen.getByText('Opening hours asked about for all seven weekdays'),
    ).toBeInTheDocument();
    expect(previewPrompt).toHaveBeenCalledWith(CLINIC_ID);

    await userEvent.click(screen.getByRole('button', { name: 'Copy the prompt' }));
    expect(writeText).toHaveBeenCalledWith(preview.text);
  });

  it('says why when the prompt cannot be rendered', async () => {
    previewPrompt.mockRejectedValue(
      new ApiError({
        type: 'https://clinicai.health/problems/not-found',
        title: 'Not Found',
        status: 404,
        detail: 'That clinic was not found.',
      }),
    );

    renderWith(<AppRoutes />, asSuperAdmin(), [`/clinics/${CLINIC_ID}/prompt`]);
    await userEvent.click(await screen.findByRole('button', { name: 'Show the prompt' }));

    expect(await screen.findByText('That clinic was not found.')).toBeInTheDocument();
  });
});
