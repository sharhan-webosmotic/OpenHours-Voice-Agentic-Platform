import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlatformAgent, PlatformAgents } from '@clinicai/api-client';
import { READ_ONLY_GRANTS, type AdminGrants } from '@clinicai/shared';
import { AppRoutes } from '../../app/routes';
import { chooseOption, renderWith, stubClient, user } from '../../test-support/harness';
import { healthOf, recordDifferences } from './agentHealth';

/** The AI agents page: whose each agent is, whether it works, and what our record gets wrong. */

type Linked = NonNullable<PlatformAgent['clinic']>;

const linked = (over: Partial<Linked> = {}): Linked => ({
  id: 'c-1',
  name: 'Sunrise Dental',
  recordedVersion: '5',
  recordedNumber: '+918045550102',
  toolSecretSet: true,
  lastCallAt: '2026-12-30T10:00:00.000Z',
  ...over,
});

const agent = (over: Partial<PlatformAgent> = {}): PlatformAgent => ({
  deploymentId: 'dep-1',
  appId: 'app-1',
  name: 'Sunrise desk',
  numbers: ['+918045550102'],
  version: '5',
  state: 'ACTIVE',
  clinic: linked(),
  ...over,
});

const SPARE = agent({
  deploymentId: 'dep-2',
  appId: 'app-2',
  name: 'Spare agent',
  numbers: ['+918045550199'],
  clinic: null,
});

const open = (answer: PlatformAgents, grants: AdminGrants = READ_ONLY_GRANTS) => {
  renderWith(
    <AppRoutes />,
    stubClient({
      user: user('INTERNAL_ADMIN'),
      bootSucceeds: true,
      grants,
      answers: { '/platform/agents': answer },
    }),
    ['/agents'],
  );
};

const row = (name: RegExp) => screen.findByRole('row', { name });

describe('whether an agent works', () => {
  it.each<[string, Partial<PlatformAgent>]>([
    ['Working', {}],
    ['Not linked', { clinic: null }],
    ['Paused in Sarvam', { state: 'PAUSED' }],
    ['Not found in Sarvam', { state: 'NOT_IN_SARVAM', version: null }],
    ['Not checked', { state: 'UNKNOWN', version: null }],
    ['Cannot book', { clinic: linked({ toolSecretSet: false }) }],
    ['Waiting for a call', { clinic: linked({ lastCallAt: null }) }],
  ])('is "%s"', (text, over) => {
    expect(healthOf(agent(over)).text).toBe(text);
  });
});

describe('our record of an agent', () => {
  it('names each thing that differs from Sarvam', () => {
    expect(recordDifferences(agent())).toEqual([]);
    expect(
      recordDifferences(
        agent({ clinic: linked({ recordedVersion: '4', recordedNumber: '+918045550100' }) }),
      ),
    ).toEqual(['Says version 4', 'Says +918045550100']);
    expect(
      recordDifferences(agent({ clinic: linked({ recordedVersion: null, recordedNumber: null }) })),
    ).toEqual(['No version saved', 'No number saved']);
  });

  it('is not judged when Sarvam gave nothing to compare it with', () => {
    expect(recordDifferences(agent({ version: null }))).toBeUndefined();
    expect(recordDifferences(SPARE)).toBeUndefined();
  });
});

describe('the AI agents page', () => {
  it('links an agent to its clinic, and gives the ids of one that has none', async () => {
    open({ items: [agent(), SPARE], problem: null });

    const mine = await row(/Sunrise desk/);
    expect(within(mine).getByRole('link', { name: 'Sunrise desk' })).toHaveAttribute(
      'href',
      '/clinics/c-1/agent',
    );
    expect(within(mine).getByText('Up to date')).toBeVisible();

    const spare = await row(/Spare agent/);
    expect(within(spare).queryByRole('link')).not.toBeInTheDocument();
    expect(within(spare).getByText('Deployment ID dep-2')).toBeVisible();
  });

  it('finds an agent by clinic or by part of its number, and by whether it works', async () => {
    open({ items: [agent(), SPARE], problem: null });
    await row(/Sunrise desk/);

    await userEvent.type(screen.getByLabelText('Search'), '0199');
    expect(screen.queryByRole('row', { name: /Sunrise desk/ })).not.toBeInTheDocument();
    expect(await row(/Spare agent/)).toBeVisible();

    await chooseOption(screen.getByLabelText('Show'), 'Working');
    expect(await screen.findByText('No agents match')).toBeVisible();

    await userEvent.clear(screen.getByLabelText('Search'));
    expect(await row(/Sunrise desk/)).toBeVisible();
  });

  it('says so when it could only show what we have saved', async () => {
    open({
      items: [agent({ name: null, numbers: [], version: null, state: 'UNKNOWN' })],
      problem: 'UNREACHABLE',
    });

    expect(await screen.findByText(/Sarvam could not be read just now/)).toBeVisible();
    // The number is ours, so the row can still be told apart.
    expect(await row(/\+918045550102/)).toBeVisible();
    expect(screen.queryByText(/Read from Sarvam just now/)).not.toBeInTheDocument();
  });

  it('says when it was read again', async () => {
    open({ items: [agent()], problem: null });
    await row(/Sunrise desk/);

    await userEvent.click(screen.getByRole('button', { name: 'Read from Sarvam' }));
    expect(await screen.findByText('Read from Sarvam.')).toBeVisible();
  });

  it('is closed to an internal admin who was not given the agent section', async () => {
    open({ items: [agent()], problem: null }, { ...READ_ONLY_GRANTS, agent: [] });

    expect(await screen.findByRole('link', { name: 'Clinics' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'AI agents' })).not.toBeInTheDocument();
    expect(screen.queryByText('Sunrise desk')).not.toBeInTheDocument();
  });
});
