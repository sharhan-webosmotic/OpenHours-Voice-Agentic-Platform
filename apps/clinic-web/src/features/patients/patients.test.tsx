import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { renderWith, stubClient, toasts, user } from '../../test-support/harness';
import { baseRoutes, PATIENT_ID, patientDetail, patientList } from '../../test-support/fixtures';
import { pickDate } from '../../test-support/datePicker';
import { PatientsPage } from './PatientsPage';
import { PatientProfilePage } from './PatientProfilePage';

/**
 * The patient screens.
 *
 * Patient data is the most sensitive thing this product holds, so two of these tests are
 * about what is NOT shown: the masked form a platform role sees, and the absence of a write
 * control for a role that may not write.
 */

const signedIn = (
  routes = baseRoutes,
  role: 'CLINIC_OWNER' | 'SUPER_ADMIN' | 'DOCTOR' = 'CLINIC_OWNER',
) => stubClient({ user: user(role), bootSucceeds: true, routes });

describe('the patient list', () => {
  it('shows a patient with their number and both appointment dates', async () => {
    renderWith(<PatientsPage />, signedIn());

    const row = await screen.findByRole('row', { name: /Test Patient One/ });

    // Grouped the way a receptionist reads it out.
    expect(within(row).getByText('+91 98765 43210')).toBeInTheDocument();
    expect(within(row).getByText('1 Oct 2026')).toBeInTheDocument();
    expect(within(row).getByText(/16 Nov 2026/)).toBeInTheDocument();
  });

  it('describes the next visit: when, what, and where it stands', async () => {
    renderWith(<PatientsPage />, signedIn());

    const row = await screen.findByRole('row', { name: /Test Patient One/ });

    // 03:30Z is 09:00 in Kolkata, and a voice booking awaiting confirmation is an AI booking.
    // Waited for: until the clinic loads, the zone is not yet known.
    expect(await within(row).findByText('16 Nov 2026 · 9:00 am')).toBeInTheDocument();
    expect(within(row).getByText('Consultation')).toBeInTheDocument();
    expect(within(row).getByText('AI Booking')).toBeInTheDocument();
    // A date of birth is a calendar day, never shifted through a zone.
    expect(within(row).getByText(/^14 Jun 1988 · \d+ yrs$/)).toBeInTheDocument();
    // On a row, sex is a labelled glyph, never the word: the word is on the profile.
    expect(within(row).getByRole('img', { name: 'Female' })).toBeInTheDocument();
    expect(within(row).queryByText(/Female/)).not.toBeInTheDocument();
    expect(within(row).getByText('test.patient.one@example.test')).toBeInTheDocument();
  });

  it('says plainly when a patient has nothing before or after today', async () => {
    const [only] = patientList.items;
    renderWith(
      <PatientsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/patients': {
          body: {
            items: [
              {
                ...only!,
                sex: null,
                email: null,
                dateOfBirth: null,
                lastAppointmentAt: null,
                nextAppointmentAt: null,
                nextAppointment: null,
              },
            ],
            nextCursor: null,
          },
        },
      }),
    );

    const row = await screen.findByRole('row', { name: /Test Patient One/ });

    expect(within(row).getByText('None yet')).toBeInTheDocument();
    expect(within(row).getByText('Not booked')).toBeInTheDocument();
    expect(within(row).getByText('Date of birth not recorded')).toBeInTheDocument();
  });

  it('heads the directory with the clinic counts, not the length of the page', async () => {
    renderWith(
      <PatientsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/patients/summary': { body: { registered: 142, upcomingVisits: 6 } },
      }),
    );

    expect(
      await screen.findByRole('heading', { name: '142 registered patients' }),
    ).toBeInTheDocument();
    expect(screen.getByText('upcoming visits')).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();
  });

  it('sends the search to the server rather than filtering what is loaded', async () => {
    const stub = signedIn();
    renderWith(<PatientsPage />, stub);
    await screen.findByRole('row', { name: /Test Patient One/ });

    await userEvent.type(screen.getByLabelText('Search patients'), 'test');

    /**
     * Debounced, so this waits. Local filtering would search only the page that happens to be
     * loaded and would fail to find the patient who is on the telephone.
     */
    await waitFor(() => {
      expect(stub.calls.requests.some((request) => request.path.includes('q=test'))).toBe(true);
    });
  });

  it('distinguishes an empty search from a clinic with no patients', async () => {
    const stub = signedIn({
      ...baseRoutes,
      'GET /api/v1/patients': { body: { items: [], nextCursor: null } },
    });

    renderWith(<PatientsPage />, stub);
    expect(await screen.findByText('No patients yet')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Search patients'), 'nobody');

    expect(await screen.findByText('Nothing matched that search')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear the search' })).toBeInTheDocument();
  });

  it('shows a masked patient as hidden rather than as missing data', async () => {
    renderWith(
      <PatientsPage />,
      signedIn(
        {
          ...baseRoutes,
          'GET /api/v1/patients': {
            body: {
              items: [{ ...patientList.items[0], fullName: null, phone: null }],
              nextCursor: null,
            },
          },
        },
        'SUPER_ADMIN',
      ),
    );

    /**
     * A platform role reads patients masked (the matrix says `read: 'masked'`), which the API
     * returns as nulled fields. "Name hidden" says a person exists and is not being shown;
     * an empty cell would read as a record with no name.
     */
    expect(await screen.findByText('Name hidden')).toBeInTheDocument();
    expect(screen.getByText('Hidden')).toBeInTheDocument();
  });

  it('offers no Add Patient to a role that may not write', async () => {
    renderWith(<PatientsPage />, signedIn(baseRoutes, 'SUPER_ADMIN'));

    await screen.findByRole('row', { name: /Name hidden|Test Patient One/ });

    // Cosmetic only: the API refuses the write regardless. The point is not to offer a door
    // the server will not open.
    expect(screen.queryByRole('button', { name: /Add Patient/ })).not.toBeInTheDocument();
  });
});

describe('adding a patient', () => {
  it('validates against the shared schema before sending anything', async () => {
    const stub = signedIn();
    renderWith(<PatientsPage />, stub);

    await userEvent.click(await screen.findByRole('button', { name: /Add Patient/ }));
    await userEvent.type(screen.getByLabelText('Full name'), 'Test Patient Two');
    await userEvent.type(screen.getByLabelText('Phone number'), '12345');
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    expect(await screen.findByText(/must be a usable phone number/)).toBeInTheDocument();
    expect(stub.calls.requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('normalises the number to E.164 before it leaves the browser', async () => {
    const stub = signedIn({
      ...baseRoutes,
      'POST /api/v1/patients': { status: 201, body: { patientId: PATIENT_ID } },
    });

    renderWith(<PatientsPage />, stub);

    await userEvent.click(await screen.findByRole('button', { name: /Add Patient/ }));
    await userEvent.type(screen.getByLabelText('Full name'), 'Test Patient Two');
    await userEvent.type(screen.getByLabelText('Phone number'), '98765 43210');
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'POST');
      // +91 applied by the shared schema's own transform, not by anything in the screen.
      expect(sent?.body).toMatchObject({ phone: '+919876543210', fullName: 'Test Patient Two' });
    });
    // The toast never names the patient: a waiting patient can read a reception screen.
    const toast = await toasts().findByText('Patient added');
    expect(toast).not.toHaveTextContent('Test Patient Two');
  });

  it('shows the server’s refusal in an error toast and keeps the form open (2026-12-03)', async () => {
    renderWith(
      <PatientsPage />,
      signedIn({
        ...baseRoutes,
        'POST /api/v1/patients': {
          status: 409,
          body: {
            type: 'about:blank',
            title: 'Conflict',
            status: 409,
            detail: 'A patient with that phone number already exists.',
          },
        },
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: /Add Patient/ }));
    await userEvent.type(screen.getByLabelText('Full name'), 'Test Patient Two');
    await userEvent.type(screen.getByLabelText('Phone number'), '98765 43210');
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    expect(
      await toasts().findByText('A patient with that phone number already exists.'),
    ).toHaveTextContent(/^Error:/);
    expect(screen.getByLabelText('Full name')).toHaveValue('Test Patient Two');
  });

  it('sends the sex and email chosen, and a blank email as not recorded', async () => {
    const stub = signedIn({
      ...baseRoutes,
      'POST /api/v1/patients': { status: 201, body: { patientId: PATIENT_ID } },
    });

    renderWith(<PatientsPage />, stub);

    await userEvent.click(await screen.findByRole('button', { name: /Add Patient/ }));
    await userEvent.type(screen.getByLabelText('Full name'), 'Test Patient Two');
    await userEvent.type(screen.getByLabelText('Phone number'), '98765 43210');
    // "Not recorded" is the starting answer, so an untouched form records nothing.
    expect(screen.getByRole('radio', { name: 'Not recorded' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Male' }));
    await userEvent.type(screen.getByLabelText('Email'), ' Two@Example.TEST ');
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'POST');
      expect(sent?.body).toMatchObject({ sex: 'MALE', email: 'two@example.test' });
    });
  });

  it('sends the date of birth picked from the calendar, which offers no later month', async () => {
    const stub = signedIn({
      ...baseRoutes,
      'POST /api/v1/patients': { status: 201, body: { patientId: PATIENT_ID } },
    });

    renderWith(<PatientsPage />, stub);

    await userEvent.click(await screen.findByRole('button', { name: /Add Patient/ }));
    await userEvent.type(screen.getByLabelText('Full name'), 'Test Patient Two');
    await userEvent.type(screen.getByLabelText('Phone number'), '98765 43210');

    // It opens on today, and nobody is born after today.
    await userEvent.click(screen.getByLabelText('Date of birth'));
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');

    await pickDate(screen.getByLabelText('Date of birth'), '1960-06-14');
    expect(screen.getByLabelText('Date of birth')).toHaveTextContent('14 Jun 1960');
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'POST');
      expect(sent?.body).toMatchObject({ dateOfBirth: '1960-06-14' });
    });
  });

  it('does not ask a new patient for a contact number, and sends none (2026-11-30)', async () => {
    const stub = signedIn({
      ...baseRoutes,
      'POST /api/v1/patients': { status: 201, body: { patientId: PATIENT_ID } },
    });

    renderWith(<PatientsPage />, stub);

    await userEvent.click(await screen.findByRole('button', { name: /Add Patient/ }));
    expect(screen.queryByLabelText('Contact number')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Full name'), 'Test Patient Two');
    await userEvent.type(screen.getByLabelText('Phone number'), '98765 43210');
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'POST');
      expect(sent?.body).toMatchObject({ phone: '+919876543210', contactPhone: null });
    });
  });

  it('sends the area and city the patient gave, and blank ones as not recorded (2026-12-10)', async () => {
    const stub = signedIn({
      ...baseRoutes,
      'POST /api/v1/patients': { status: 201, body: { patientId: PATIENT_ID } },
    });

    renderWith(<PatientsPage />, stub);

    await userEvent.click(await screen.findByRole('button', { name: /Add Patient/ }));
    await userEvent.type(screen.getByLabelText('Full name'), 'Test Patient Two');
    await userEvent.type(screen.getByLabelText('Phone number'), '98765 43210');
    await userEvent.type(screen.getByLabelText('Area'), 'Satellite');
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'POST');
      expect(sent?.body).toMatchObject({ area: 'Satellite', city: null });
    });
  });

  it('refuses an email that is not one before sending anything', async () => {
    const stub = signedIn();
    renderWith(<PatientsPage />, stub);

    await userEvent.click(await screen.findByRole('button', { name: /Add Patient/ }));
    await userEvent.type(screen.getByLabelText('Full name'), 'Test Patient Two');
    await userEvent.type(screen.getByLabelText('Phone number'), '98765 43210');
    await userEvent.type(screen.getByLabelText('Email'), 'not-an-address');
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    expect(await screen.findByText(/not a valid email address/)).toBeInTheDocument();
    expect(stub.calls.requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('shows a field error the server raised against the field it names', async () => {
    renderWith(
      <PatientsPage />,
      signedIn({
        ...baseRoutes,
        'POST /api/v1/patients': {
          status: 400,
          body: {
            type: 'about:blank',
            title: 'Validation Failed',
            status: 400,
            detail: 'The request is invalid.',
            errors: [{ field: 'body.fullName', message: 'is already in use' }],
          },
        },
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: /Add Patient/ }));
    await userEvent.type(screen.getByLabelText('Full name'), 'Test Patient Two');
    await userEvent.type(screen.getByLabelText('Phone number'), '9876543210');
    await userEvent.click(screen.getByRole('button', { name: 'Save patient' }));

    // Against the field, not at the top: `body.` is stripped because the form knows its
    // fields by their own names.
    expect(await screen.findByText('is already in use')).toBeInTheDocument();
  });
});

describe('the patient profile', () => {
  /**
   * Rendered THROUGH A ROUTE, not as a bare element.
   *
   * The profile reads its patient id from the path with `useParams`, so a bare render gives it
   * no id, skips the query and spins for ever. Routing it the way the application routes it is
   * also the only way the back link and the id are tested at all.
   */
  const renderProfile = (routes = baseRoutes) =>
    renderWith(
      <Routes>
        <Route path="/patients/:patientId" element={<PatientProfilePage />} />
      </Routes>,
      signedIn(routes),
      [`/patients/${PATIENT_ID}`],
    );

  it('shows the record, the history and the notes', async () => {
    renderProfile();

    expect(await screen.findByText('Test Patient One')).toBeInTheDocument();
    expect(screen.getByText('14 Jun 1988')).toBeInTheDocument();
    expect(screen.getByText('Prefers morning appointments.')).toBeInTheDocument();
    expect(screen.getByText(/^Female · \d+ years old$/)).toBeInTheDocument();
    expect(screen.getByText('test.patient.one@example.test')).toBeInTheDocument();
    // The timeline: the month on the line, then the visit's date, weekday and time beside it.
    const month = screen.getByRole('region', { name: 'November 2026' });
    expect(within(month).getByText('16 Nov')).toBeInTheDocument();
    expect(within(month).getByText('Mon · 9:00 am')).toBeInTheDocument();
    // The card names the status in words (2026-12-03), and the month says how many it holds.
    expect(within(month).getByText(/^(Pending|AI Booking|Confirmed)$/)).toBeInTheDocument();
    expect(within(month).getByText('· 1 appointment')).toBeInTheDocument();
  });

  it('leads with the next appointment, naming its doctor', async () => {
    renderProfile();

    expect(await screen.findByText('Next appointment')).toBeInTheDocument();
    expect(screen.getByText('Mon, 16 Nov 2026 at 9:00 am · Dr Test Doctor')).toBeInTheDocument();
  });

  it('opens the same appointment drawer from the timeline', async () => {
    renderProfile();

    await userEvent.click(await screen.findByRole('button', { name: 'View appointment' }));

    // The appointments screen's own drawer, loaded by id, with its actions.
    const dialog = await screen.findByRole('dialog', { name: 'Test Patient One' });
    expect(within(dialog).getByRole('button', { name: 'Edit or reschedule' })).toBeInTheDocument();
  });

  it('keeps the timeline newest first, month by month, with a way into every visit', async () => {
    const [visit] = patientDetail.appointments;
    if (visit === undefined) {
      throw new Error('The fixture patient has no appointment.');
    }
    // Three visits over two months: the alternating layout must not reorder them.
    const appointments = [
      { ...visit, id: 'a-dec', startAt: '2026-12-02T05:00:00.000Z', serviceName: 'Review' },
      { ...visit, id: 'a-nov-2', startAt: '2026-11-20T05:00:00.000Z', serviceName: 'Dressing' },
      { ...visit, id: 'a-nov-1', startAt: '2026-11-03T05:00:00.000Z', serviceName: 'Consultation' },
    ];
    renderProfile({
      ...baseRoutes,
      [`GET /api/v1/patients/${PATIENT_ID}`]: { body: { ...patientDetail, appointments } },
    });

    const december = await screen.findByRole('region', { name: 'December 2026' });
    const november = screen.getByRole('region', { name: 'November 2026' });
    expect(december.compareDocumentPosition(november)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    expect(within(december).getAllByRole('listitem')).toHaveLength(1);
    expect(within(december).getByText('Review')).toBeInTheDocument();
    const novemberVisits = within(november).getAllByRole('listitem');
    expect(novemberVisits.map((row) => within(row).getByRole('strong').textContent)).toEqual([
      'Dressing',
      'Consultation',
    ]);

    // Each visit, on either side of the line, still opens its own appointment.
    for (const row of [...within(december).getAllByRole('listitem'), ...novemberVisits]) {
      expect(within(row).getByRole('button', { name: 'View appointment' })).toBeInTheDocument();
    }
  });

  describe('on a fixed day', () => {
    // Only the clock is fixed: timers stay real, so the queries and the clicks still run.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-11-25T06:00:00.000Z'));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const visit = (id: string, startAt: string, serviceName: string) => {
      const [first] = patientDetail.appointments;
      if (first === undefined) {
        throw new Error('The fixture patient has no appointment.');
      }
      return { ...first, id, startAt, serviceName };
    };

    const withAppointments = (appointments: readonly ReturnType<typeof visit>[]) => ({
      ...baseRoutes,
      [`GET /api/v1/patients/${PATIENT_ID}`]: { body: { ...patientDetail, appointments } },
    });

    it('marks today between what is still to come and what has happened', async () => {
      renderProfile(
        withAppointments([
          visit('a-1', '2026-11-30T05:00:00.000Z', 'Review'),
          visit('a-2', '2026-11-20T05:00:00.000Z', 'Dressing'),
        ]),
      );

      const today = await screen.findByRole('separator', { name: 'Today · Wed 25 Nov' });
      const after = screen.getByText('Review').closest('li');
      const before = screen.getByText('Dressing').closest('li');
      expect(after?.compareDocumentPosition(today)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(today.compareDocumentPosition(before as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      // A separator, not an appointment: the month still counts two.
      const month = screen.getByRole('region', { name: 'November 2026' });
      expect(within(month).getAllByRole('listitem')).toHaveLength(2);
    });

    it('folds the months after the first three behind one button', async () => {
      renderProfile(
        withAppointments([
          visit('a-nov', '2026-11-10T05:00:00.000Z', 'Review'),
          visit('a-oct', '2026-10-10T05:00:00.000Z', 'Review'),
          visit('a-sep', '2026-09-10T05:00:00.000Z', 'Review'),
          visit('a-aug', '2026-08-10T05:00:00.000Z', 'Dressing'),
          visit('a-jul', '2026-07-10T05:00:00.000Z', 'Dressing'),
        ]),
      );

      await screen.findByRole('region', { name: 'September 2026' });
      expect(screen.queryByRole('region', { name: 'August 2026' })).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Show 2 earlier appointments' }));

      expect(screen.getByRole('region', { name: 'August 2026' })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'July 2026' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show fewer' })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });
  });

  it('offers no upload or follow-up control that has nothing behind it', async () => {
    renderProfile();
    await screen.findByText('Patient timeline');

    expect(screen.queryByRole('button', { name: /Upload/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /follow-up/i })).not.toBeInTheDocument();
  });

  it('says plainly when nothing is booked next', async () => {
    renderProfile({
      ...baseRoutes,
      [`GET /api/v1/patients/${PATIENT_ID}`]: {
        body: { ...patientDetail, nextAppointment: null, nextAppointmentAt: null },
      },
    });

    expect(await screen.findByText('Nothing is booked for this patient.')).toBeInTheDocument();
  });

  it('says so when the patient has no appointments', async () => {
    renderProfile({
      ...baseRoutes,
      [`GET /api/v1/patients/${PATIENT_ID}`]: { body: { ...patientDetail, appointments: [] } },
    });

    expect(await screen.findByText('No appointments yet.')).toBeInTheDocument();
  });

  it('shows a not-found patient as not found, with a way back', async () => {
    renderProfile({
      ...baseRoutes,
      [`GET /api/v1/patients/${PATIENT_ID}`]: {
        status: 404,
        body: { type: 'about:blank', title: 'Not Found', status: 404, detail: 'Gone.' },
      },
    });

    expect(await screen.findByText('That patient was not found.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to patients' })).toBeInTheDocument();
    // No retry on a 404: the record is not there, and asking again will not change that.
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });
});

describe('booking from a patient profile (2026-11-30)', () => {
  it('opens the booking sheet over the profile, with the patient already chosen', async () => {
    renderWith(
      <Routes>
        <Route path="/patients/:patientId" element={<PatientProfilePage />} />
      </Routes>,
      signedIn(),
      [`/patients/${PATIENT_ID}`],
    );

    await userEvent.click(await screen.findByRole('button', { name: /Create appointment/ }));

    const dialog = await screen.findByRole('dialog', { name: /Book/ });
    // Chosen already, so the search gives way to the patient with a way to change it.
    expect(await within(dialog).findByRole('button', { name: /Change/ })).toBeInTheDocument();
    // The profile is still the page behind the sheet: nothing navigated away.
    expect(screen.getByRole('button', { name: /Create appointment/ })).toBeInTheDocument();
  });
});
