import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseOption, renderWith, stubClient, toasts, user } from '../../test-support/harness';
import { pickDate } from '../../test-support/datePicker';
import {
  ALWAYS_ON_AI_HOURS,
  baseRoutes,
  call,
  CALL_ID,
  callDetail,
  clinic,
  ORGANISATION_ID,
} from '../../test-support/fixtures';
import { CallsPage } from './CallsPage';

/**
 * Call History and its drawer.
 *
 * WHAT THESE TESTS ARE REALLY FOR. The prototype's version of this screen is the most
 * fictional one in the whole export: its own banner says the call records and summaries are
 * invented. So most of what is worth asserting here is about honesty rather than layout: that
 * no summary is claimed, that a missing recording says which of three things happened, that
 * the review controls are visibly inert rather than absent, and that a role which may not
 * hear a recording is told so instead of being handed a dead button.
 */

const signedIn = (
  routes = baseRoutes,
  role: 'CLINIC_OWNER' | 'DOCTOR' | 'SUPER_ADMIN' | 'STAFF' = 'CLINIC_OWNER',
) => stubClient({ user: user(role), bootSucceeds: true, routes });

const openDetails = async (): Promise<void> => {
  await userEvent.click(await screen.findByRole('button', { name: 'Open details' }));
};

describe('the call list', () => {
  it('shows a call with its caller, duration and local time', async () => {
    renderWith(<CallsPage />, signedIn());

    const row = await screen.findByRole('row', { name: /Test Patient One/ });

    // 06:30Z is 12:00 in Asia/Kolkata, so this is also an assertion that the conversion ran.
    expect(within(row).getByText('12:00 pm')).toBeInTheDocument();
    expect(within(row).getByText('1m 32s')).toBeInTheDocument();
    expect(within(row).getByText('Incoming')).toBeInTheDocument();
  });

  it('keeps the date and its heading from wrapping word by word', async () => {
    renderWith(<CallsPage />, signedIn());

    const row = await screen.findByRole('row', { name: /Test Patient One/ });

    /**
     * jsdom has no layout, so this pins the classes rather than the widths. At tablet width
     * the table squeezed this column first and stacked "3 / Dec / 2026 / 12:22 / pm", one
     * word per line; the rendered result was checked by hand at 768 px.
     */
    const time = within(row).getByText('12:00 pm');
    expect(time.parentElement).toHaveClass('whitespace-nowrap');
    expect(screen.getByRole('columnheader', { name: 'Time & date' })).toHaveClass(
      'whitespace-nowrap',
    );
  });

  it('says a call is not classified rather than inventing an outcome', async () => {
    renderWith(<CallsPage />, signedIn());

    const row = await screen.findByRole('row', { name: /Test Patient One/ });

    /**
     * `calls.outcome` is `NONE` on every row today because nothing writes it. "Not
     * classified" is the honest rendering; the prototype's "Booked" would be a claim about
     * what the agent did on the call.
     */
    expect(within(row).getByText('Not classified')).toBeInTheDocument();
  });

  it('falls back to the number when the caller matched no patient', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/calls': {
          body: { items: [{ ...call, patient: null }], nextCursor: null, total: 1 },
        },
      }),
    );

    // A number is not a name, and showing nothing would make the row look broken.
    expect(await screen.findByText('+919876543210')).toBeInTheDocument();
  });

  it('says who ended each call, and a dash where Sarvam has not said', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/calls': {
          body: {
            items: [
              call,
              {
                ...call,
                id: 'call-agent',
                patient: null,
                fromE164: '+919800000002',
                endedBy: 'AGENT',
              },
              {
                ...call,
                id: 'call-unknown',
                patient: null,
                fromE164: '+919800000003',
                endedBy: null,
              },
            ],
            nextCursor: null,
            total: 3,
          },
        },
      }),
    );

    expect(await screen.findByRole('columnheader', { name: 'Ended by' })).toBeInTheDocument();
    const patientRow = await screen.findByRole('row', { name: /Test Patient One/ });
    expect(within(patientRow).getByText('Caller')).toBeInTheDocument();
    expect(
      within(screen.getByRole('row', { name: /\+919800000002/ })).getByText('AI receptionist'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('row', { name: /\+919800000003/ })).getByText('—'),
    ).toBeInTheDocument();
  });

  it('sends the search to the server rather than filtering the page', async () => {
    const stub = signedIn();
    renderWith(<CallsPage />, stub);
    await screen.findByRole('row', { name: /Test Patient One/ });

    await userEvent.type(screen.getByLabelText('Search calls'), '98765');

    await waitFor(() => {
      expect(stub.calls.requests.some((request) => request.path.includes('q=98765'))).toBe(true);
    });
  });

  // A From and To range of clinic days (2026-12-23), resolved in the clinic's zone by the API.
  it('asks for the range of clinic days chosen', async () => {
    const stub = signedIn();
    renderWith(<CallsPage />, stub);
    await screen.findByRole('row', { name: /Test Patient One/ });

    await pickDate(screen.getByLabelText('From'), '2026-11-02');
    await pickDate(screen.getByLabelText('To'), '2026-11-05');

    await waitFor(() => {
      const asked = stub.calls.requests.find(
        (request) =>
          request.path.includes('from=2026-11-02') && request.path.includes('to=2026-11-05'),
      );
      expect(asked).toBeDefined();
    });
  });

  it('leaves the end open when only a start is chosen', async () => {
    const stub = signedIn();
    renderWith(<CallsPage />, stub);
    await screen.findByRole('row', { name: /Test Patient One/ });

    await pickDate(screen.getByLabelText('From'), '2026-11-02');

    await waitFor(() => {
      const asked = stub.calls.requests.find((request) => request.path.includes('from=2026-11-02'));
      expect(asked).toBeDefined();
      expect(asked?.path).not.toContain('to=');
    });
    expect(screen.getByRole('button', { name: 'Clear dates' })).toBeInTheDocument();
  });

  it('distinguishes a clinic with no calls from filters that matched nothing', async () => {
    const stub = signedIn({
      ...baseRoutes,
      'GET /api/v1/calls': { body: { items: [], nextCursor: null, total: 0 } },
    });

    renderWith(<CallsPage />, stub);

    expect(await screen.findByText('No calls yet')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Search calls'), '55555');

    expect(await screen.findByText('Nothing matched those filters')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear the filters' })).toBeInTheDocument();
  });
});

describe('the call drawer', () => {
  it('shows the transcript with each turn attributed', async () => {
    renderWith(<CallsPage />, signedIn());
    await openDetails();

    const dialog = await screen.findByRole('dialog');

    // Awaited: the drawer opens on the row the list already holds, and the transcript is a
    // second request that lands a tick later.
    expect(
      await within(dialog).findByText('I would like an appointment on Tuesday.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('There is ten thirty. Shall I book that?')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Caller')).not.toHaveLength(0);
  });

  it('invents no summary when none came back for the call', async () => {
    renderWith(<CallsPage />, signedIn());
    await openDetails();

    const dialog = await screen.findByRole('dialog');

    /**
     * A summary of a clinical conversation invented by this screen would be read as the
     * clinic's own record of the call. Only Sarvam's own, from the agent's output variable, is
     * shown (2026-11-30); without one, the card says so.
     */
    expect(within(dialog).getByText(/No summary came back for this call/)).toBeInTheDocument();
  });

  it('says in an error toast why a recording could not be opened (2026-12-03)', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...baseRoutes,
        [`GET /api/v1/calls/${CALL_ID}/recording-url`]: {
          status: 404,
          body: {
            type: 'about:blank',
            title: 'Not Found',
            status: 404,
            detail: 'This recording is no longer available.',
          },
        },
      }),
    );
    await openDetails();
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Play recording' }));

    expect(await toasts().findByText('This recording is no longer available.')).toHaveTextContent(
      /^Error:/,
    );
  });

  // The transcript follows the recording, by estimate (2026-12-23): Sarvam sends no line times.
  it('marks the line being played, and plays from a line that is clicked', async () => {
    renderWith(<CallsPage />, signedIn());
    await openDetails();
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Play recording' }));
    await within(dialog).findByRole('button', { name: /^(Play|Pause) call recording$/ });

    // jsdom plays nothing, so the element is told its length and position, as a browser would.
    const audio = dialog.ownerDocument.querySelector('audio');
    if (audio === null) {
      throw new Error('no audio element');
    }
    let at = 0;
    Object.defineProperty(audio, 'duration', { configurable: true, get: () => 60 });
    Object.defineProperty(audio, 'paused', { configurable: true, get: () => false });
    Object.defineProperty(audio, 'currentTime', {
      configurable: true,
      get: () => at,
      set: (value: number) => {
        at = value;
      },
    });
    at = 55;
    fireEvent.loadedMetadata(audio);
    fireEvent.timeUpdate(audio);

    expect(
      await within(dialog).findByText('Follows the recording approximately'),
    ).toBeInTheDocument();
    const lines = within(dialog).getAllByRole('listitem');
    expect(lines.at(-1)).toHaveAttribute('aria-current', 'true');
    expect(lines[0]).not.toHaveAttribute('aria-current');

    await userEvent.click(within(lines[0] as HTMLElement).getByRole('button'));
    expect(at).toBe(0);
  });

  // A link that stops working is replaced, not reported (2026-12-23): it lives five minutes.
  describe('a recording link that stops working', () => {
    const openPlayer = async () => {
      const stub = signedIn();
      renderWith(<CallsPage />, stub);
      await openDetails();
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Play recording' }));
      await within(dialog).findByRole('button', { name: /^(Play|Pause) call recording$/ });
      const audio = dialog.ownerDocument.querySelector('audio');
      if (audio === null) {
        throw new Error('no audio element');
      }
      const mints = () =>
        stub.calls.requests.filter((request) => request.path.includes('recording-url')).length;
      return { dialog, audio, mints };
    };

    it('fetches a fresh link and carries on, saying nothing', async () => {
      const { dialog, audio, mints } = await openPlayer();
      expect(mints()).toBe(1);

      fireEvent.error(audio);

      await waitFor(() => {
        expect(mints()).toBe(2);
      });
      expect(within(dialog).queryByText(/could not be loaded/)).toBeNull();
    });

    it('says so, with a way to try again, only when a fresh link fails too', async () => {
      const { dialog, audio, mints } = await openPlayer();

      fireEvent.error(audio);
      await waitFor(() => {
        expect(mints()).toBe(2);
      });
      fireEvent.error(audio);

      expect(
        await within(dialog).findByText('The recording could not be loaded right now.'),
      ).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
      await waitFor(() => {
        expect(mints()).toBe(3);
      });
    });
  });

  // In the header too (2026-12-23), which stays in view while the transcript scrolls.
  it('shows when the call was in the header as well as in the overview', async () => {
    renderWith(<CallsPage />, signedIn());
    await openDetails();
    const dialog = await screen.findByRole('dialog');

    const heading = within(dialog).getByRole('heading', { level: 2 });
    expect(heading.parentElement).toHaveTextContent(/12:00 pm/);
    expect(within(dialog).getAllByText(/, 12:00 pm$/)).toHaveLength(2);
  });

  it('plays a recording only when asked, and says the play is logged', async () => {
    const stub = signedIn();
    renderWith(<CallsPage />, stub);
    await openDetails();

    const dialog = await screen.findByRole('dialog');

    /**
     * NOT MINTED ON RENDER. The URL is short-lived and every mint is an audit row against
     * the person who asked, so opening a drawer must not claim somebody listened.
     */
    expect(stub.calls.requests.some((request) => request.path.includes('recording-url'))).toBe(
      false,
    );
    expect(within(dialog).getByText(/logged against your account/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Play recording' }));

    await waitFor(() => {
      expect(stub.calls.requests.some((request) => request.path.includes('recording-url'))).toBe(
        true,
      );
    });

    // The clinic's own player, not the browser's: a named play control, a scrubber a keyboard
    // and a screen reader can use, and the speed control.
    expect(
      await within(dialog).findByRole('button', { name: /^(Play|Pause) call recording$/ }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('slider', { name: 'Position in call recording' }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: /Playback speed 1 times/ }),
    ).toBeInTheDocument();
  });

  it('says which of three things happened when there is no recording', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/calls': {
          body: { items: [{ ...call, hasRecording: false }], nextCursor: null, total: 1 },
        },
      }),
    );
    await openDetails();

    const dialog = await screen.findByRole('dialog');

    // "No recording" and "not copied yet" are different things to a receptionist, and the
    // screen cannot tell them apart, so it says both rather than picking one.
    expect(within(dialog).getByText(/may not have been recorded/)).toBeInTheDocument();
    expect(
      within(dialog).queryByRole('button', { name: 'Play recording' }),
    ).not.toBeInTheDocument();
  });

  /**
   * A webhook's call is checked against Sarvam's records after it arrives (D-006). Only a
   * call Sarvam does not have is flagged: not one that is merely unchecked, and never one that
   * simply has no recording, or a clinic that does not record would see it on every call.
   */
  it.each([
    ['not found in Sarvam’s records', { verification: 'NOT_FOUND' }, true],
    ['verified', { verification: 'VERIFIED' }, false],
    ['not checked yet', { verification: 'UNCHECKED' }, false],
    ['verified, with no recording', { verification: 'VERIFIED', hasRecording: false }, false],
  ] as const)('flags a call that is %s: %s', async (_label, overrides, flagged) => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/calls': {
          body: { items: [{ ...call, ...overrides }], nextCursor: null, total: 1 },
        },
      }),
    );
    await openDetails();

    const dialog = await screen.findByRole('dialog');
    const warning = within(dialog).queryByText(/Sarvam has no record of this call/);

    if (flagged) {
      expect(warning).toBeInTheDocument();
    } else {
      expect(warning).not.toBeInTheDocument();
    }
  });

  it('tells a doctor their role cannot play recordings', async () => {
    renderWith(<CallsPage />, signedIn(baseRoutes, 'DOCTOR'));
    await openDetails();

    const dialog = await screen.findByRole('dialog');

    /**
     * `recordings: none` for a doctor. Cosmetic, as ever: the API refuses it regardless. The
     * point is not to offer a door the server will not open, and to say why rather than
     * leaving a gap where a player would be.
     */
    expect(within(dialog).getByText(/role cannot play call recordings/)).toBeInTheDocument();
    expect(
      within(dialog).queryByRole('button', { name: 'Play recording' }),
    ).not.toBeInTheDocument();
  });

  it('offers no control the platform cannot honour', async () => {
    renderWith(<CallsPage />, signedIn());
    await openDetails();

    const dialog = await screen.findByRole('dialog');

    // Removed at the clinic's request (2026-12-01): they were disabled, marked "Soon".
    expect(within(dialog).queryByRole('button', { name: /Mark as reviewed/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Create follow-up/ })).toBeNull();
  });

  it('says who ended the call in the overview', async () => {
    renderWith(<CallsPage />, signedIn());
    await openDetails();

    const overview = within(await screen.findByRole('dialog')).getByRole('region', {
      name: 'Overview',
    });

    expect(within(overview).getByText('Ended by')).toBeInTheDocument();
    expect(within(overview).getByText('Caller')).toBeInTheDocument();
  });

  it('links to the related appointment from the overview', async () => {
    renderWith(<CallsPage />, signedIn());
    await openDetails();

    const overview = within(await screen.findByRole('dialog')).getByRole('region', {
      name: 'Overview',
    });

    expect(
      within(overview).getByRole('link', { name: 'View related appointment' }),
    ).toBeInTheDocument();
  });

  it('links nowhere when no appointment is linked', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/calls': {
          body: { items: [{ ...call, appointmentId: null }], nextCursor: null, total: 1 },
        },
        [`GET /api/v1/calls/${CALL_ID}`]: {
          body: { ...callDetail, call: { ...call, appointmentId: null } },
        },
      }),
    );
    await openDetails();

    const dialog = await screen.findByRole('dialog');

    expect(
      within(dialog).queryByRole('link', { name: 'View related appointment' }),
    ).not.toBeInTheDocument();
  });

  it('opens as a drawer, with the player in its fixed foot below the transcript', async () => {
    renderWith(<CallsPage />, signedIn());
    await openDetails();

    const dialog = await screen.findByRole('dialog');
    const play = within(dialog).getByRole('button', { name: 'Play recording' });
    const transcript = within(dialog).getByText('Transcript');

    // The player comes after the transcript in the document: the foot bar, not a card above it.
    expect(
      transcript.compareDocumentPosition(play) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('says a transcript is missing rather than showing an empty conversation', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...baseRoutes,
        [`GET /api/v1/calls/${CALL_ID}`]: { body: { ...callDetail, transcript: [] } },
      }),
    );
    await openDetails();

    const dialog = await screen.findByRole('dialog');

    expect(await within(dialog).findByText(/No transcript was stored/)).toBeInTheDocument();
  });
});

describe('the voice agent dashboard', () => {
  const mapped = {
    ...baseRoutes,
    [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
      body: {
        ...clinic,
        sarvamMapping: {
          sarvamAppId: 'app_fixture',
          sarvamAppVersion: '3',
          sarvamDeploymentId: 'dep_fixture',
          sarvamConnectionId: 'conn_fixture',
          agentPhone: '+918000012345',
          promptVersion: 'v1',
          toolSecretSet: true,
          toolSecretSetAt: '2026-11-01T00:00:00.000Z',
        },
        voiceAgent: { state: 'LIVE', missing: [] },
        aiHours: ALWAYS_ON_AI_HOURS,
      },
    },
  };

  it('takes the state from the server, not from the agent row being switched on', async () => {
    // The fixture clinic is not configured, as the server reports a console-made clinic.
    renderWith(<CallsPage />, signedIn());

    expect(await screen.findByText('Not configured')).toBeInTheDocument();
    expect(screen.queryByText('Live')).not.toBeInTheDocument();
  });

  it('names what a partly configured agent still needs', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...mapped,
        [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
          body: {
            ...clinic,
            voiceAgent: { state: 'PARTLY_CONFIGURED', missing: ['TOOL_SECRET'] },
          },
        },
      }),
    );

    expect(await screen.findByText('Partly configured')).toBeInTheDocument();
    expect(screen.getByText(/still needs the tool secret/)).toBeInTheDocument();
  });

  it('calls a set-up agent offline when no phone forwards calls to it', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...mapped,
        [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
          body: { ...clinic, voiceAgent: { state: 'LIVE', missing: [] }, aiHours: [] },
        },
      }),
    );

    expect(await screen.findByText('Offline')).toBeInTheDocument();
    expect(screen.queryByText('Live')).not.toBeInTheDocument();
    expect(screen.getByText(/No AI hours are set on a clinic phone yet/)).toBeInTheDocument();
  });

  it('shows the agent number beside its state, in the log heading', async () => {
    renderWith(<CallsPage />, signedIn(mapped));

    expect(await screen.findByText('Live')).toBeInTheDocument();
    expect(screen.getByText('+91 80000 12345')).toBeInTheDocument();
  });

  it('no longer carries the dashboard cards, nor asks for the counts behind them', async () => {
    const stub = signedIn(mapped);
    renderWith(<CallsPage />, stub);

    expect(await screen.findByText('Call log')).toBeInTheDocument();
    expect(screen.queryByText('Booking rate')).not.toBeInTheDocument();
    expect(screen.queryByText('Prompt version')).not.toBeInTheDocument();
    expect(stub.calls.requests.some((request) => request.path.includes('/analytics/'))).toBe(false);
  });
});

describe('the number of calls (2026-12-01)', () => {
  it('shows every call the server counted, not the rows on this page', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/calls': { body: { items: [call], nextCursor: 'next', total: 20 } },
      }),
    );

    expect(await screen.findByText('20 calls')).toBeInTheDocument();
  });

  it('says the count is of matches while a filter narrows the log', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/calls': { body: { items: [call], nextCursor: null, total: 1 } },
      }),
    );

    await chooseOption(await screen.findByLabelText('Call type'), 'Incoming');

    expect(await screen.findByText('1 call matches')).toBeInTheDocument();
  });
});

describe('the call list a card opens (2026-11-27)', () => {
  it('starts on the day and the status the link names', async () => {
    const stub = signedIn();
    renderWith(<CallsPage />, stub, ['/calls?day=2026-11-02&direction=INBOUND&status=MISSED']);

    await waitFor(() => {
      const asked = stub.calls.requests.find((request) =>
        request.path.startsWith('/api/v1/calls?'),
      );
      // The one day the link names, as both ends of the range.
      expect(asked?.path).toContain('from=2026-11-02');
      expect(asked?.path).toContain('to=2026-11-02');
      expect(asked?.path).toContain('direction=INBOUND');
      expect(asked?.path).toContain('status=MISSED');
    });
  });

  it('ignores a link value that names nothing real', async () => {
    const stub = signedIn();
    renderWith(<CallsPage />, stub, ['/calls?day=yesterday&status=LOST']);

    await waitFor(() => {
      const asked = stub.calls.requests.find((request) =>
        request.path.startsWith('/api/v1/calls?'),
      );
      expect(asked).toBeDefined();
      expect(asked?.path).not.toContain('status=');
      expect(asked?.path).not.toContain('from=');
    });
  });
});

describe('what the agent pulled out of a call (2026-11-30)', () => {
  it('shows the summary, and says the AI receptionist wrote it', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/calls': {
          body: {
            items: [{ ...call, summary: 'Caller booked an ECG for Tuesday.' }],
            nextCursor: null,
            total: 1,
          },
        },
      }),
    );

    await openDetails();
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByText('Caller booked an ECG for Tuesday.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Written by the AI receptionist/)).toBeInTheDocument();
  });

  it('names a caller with no record by the name they gave, and says where it came from', async () => {
    renderWith(
      <CallsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/calls': {
          body: {
            items: [{ ...call, patient: null, callerName: 'Test Spoken' }],
            nextCursor: null,
            total: 1,
          },
        },
      }),
    );

    const row = await screen.findByRole('row', { name: /Test Spoken/ });
    expect(within(row).getByText(/name said on the call/)).toBeInTheDocument();
  });
});

describe('the call table row (2026-12-01)', () => {
  const withCalls = (items: readonly (typeof call)[]) =>
    signedIn({
      ...baseRoutes,
      'GET /api/v1/calls': { body: { items, nextCursor: null, total: items.length } },
    });

  it('tags a patient’s call and a new caller’s, beside the name and not as a column', async () => {
    renderWith(
      <CallsPage />,
      withCalls([
        call,
        { ...call, id: 'c-new', patient: null, knownCaller: false, fromE164: '+919700000999' },
      ]),
    );

    expect(await screen.findByText('Patient')).toBeInTheDocument();
    // "New" on screen, still "New caller" to a screen reader.
    const tag = screen.getByText('New');
    expect(tag).toHaveTextContent('New caller');
    expect(within(tag).getByText('caller')).toHaveClass('sr-only');
    expect(screen.queryByRole('columnheader', { name: /new|patient/i })).toBeNull();
  });

  it('says nothing about the caller when the server does not say', async () => {
    renderWith(<CallsPage />, withCalls([{ ...call, knownCaller: null }]));

    await screen.findByText('Test Patient One');
    expect(screen.queryByText('Patient')).not.toBeInTheDocument();
    expect(screen.queryByText('New')).not.toBeInTheDocument();
  });

  it('plays a recorded call from its row, opening the call already playing', async () => {
    const stub = withCalls([call]);
    renderWith(<CallsPage />, stub);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Play the call from Test Patient One' }),
    );

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => {
      expect(stub.calls.requests.some((request) => request.path.includes('recording-url'))).toBe(
        true,
      );
    });
  });

  it('offers no play button for a call with no recording, or a role that may not hear it', async () => {
    const { unmount } = renderWith(<CallsPage />, withCalls([{ ...call, hasRecording: false }]));
    await screen.findByText('Test Patient One');
    expect(screen.queryByRole('button', { name: /Play the call/ })).not.toBeInTheDocument();
    unmount();

    renderWith(
      <CallsPage />,
      signedIn(
        {
          ...baseRoutes,
          'GET /api/v1/calls': { body: { items: [call], nextCursor: null, total: 1 } },
        },
        'DOCTOR',
      ),
    );
    await screen.findByText('Test Patient One');
    expect(screen.queryByRole('button', { name: /Play the call/ })).not.toBeInTheDocument();
  });
});

describe('a call the AI receptionist flagged (D-037)', () => {
  const flagged = {
    ...call,
    needsAttention: true,
    attentionReason: 'Wants Panchakarma timings.',
  };
  const flaggedRoutes = {
    ...baseRoutes,
    'GET /api/v1/calls': { body: { items: [flagged], nextCursor: null, total: 1 } },
    [`GET /api/v1/calls/${CALL_ID}`]: { body: { ...callDetail, call: flagged } },
  };

  it('marks the row as needing attention, ahead of how the call ended', async () => {
    renderWith(<CallsPage />, signedIn(flaggedRoutes));

    const row = await screen.findByRole('row', { name: /Test Patient One/ });
    expect(within(row).getByText('Needs attention')).toBeInTheDocument();
  });

  it('shows the agent’s reason in the drawer, and says the agent gave it', async () => {
    renderWith(<CallsPage />, signedIn(flaggedRoutes));
    await openDetails();

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Wants Panchakarma timings\./)).toBeInTheDocument();
    expect(
      within(dialog).getByText('Flagged by the AI receptionist after the call.'),
    ).toBeInTheDocument();
    // A flag, not an error (2026-12-14): the notice opens with its own label.
    const notice = within(dialog).getByRole('alert');
    expect(notice).toHaveTextContent(/^Needs attention\. Wants Panchakarma timings\./);
    expect(notice).not.toHaveTextContent('Error');
  });

  // One Outcome filter, with what the column shows (2026-12-11): no separate flag pill, and no
  // Ringing or In progress, which pass in a minute.
  it('offers the outcomes the column shows, and asks for the calls needing attention', async () => {
    const stub = signedIn();
    renderWith(<CallsPage />, stub);
    await screen.findByRole('row', { name: /Test Patient One/ });

    expect(screen.queryByLabelText('Needs attention')).toBeNull();
    const outcome = screen.getByLabelText('Outcome');
    await userEvent.click(outcome);
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'All outcomes',
      'Needs attention',
      'Answered',
      'Missed',
    ]);
    await userEvent.click(screen.getByRole('option', { name: 'Needs attention' }));

    await waitFor(() => {
      expect(
        stub.calls.requests.some((request) => request.path.includes('needsAttention=true')),
      ).toBe(true);
    });
  });

  it('opens already filtered from a link, and shows no badge on an unflagged call', async () => {
    const stub = signedIn();
    renderWith(<CallsPage />, stub, ['/calls?attention=flagged']);

    const row = await screen.findByRole('row', { name: /Test Patient One/ });
    expect(within(row).queryByText('Needs attention')).not.toBeInTheDocument();
    expect(
      stub.calls.requests.some((request) => request.path.includes('needsAttention=true')),
    ).toBe(true);
  });
});
