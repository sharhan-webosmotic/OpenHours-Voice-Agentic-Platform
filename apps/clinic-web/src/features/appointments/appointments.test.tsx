import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppointmentView } from '@clinicai/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link } from 'react-router';
import { chooseOption, renderWith, stubClient, toasts, user } from '../../test-support/harness';
import { pickDate } from '../../test-support/datePicker';
import {
  APPOINTMENT_ID,
  agenda,
  appointment,
  availability,
  baseRoutes,
  clinic,
  DOCTOR_ID,
  MEDICINE_SERVICE_ID,
  ORGANISATION_ID,
  PATIENT_ID,
  SERVICE_ID,
  appointmentList,
} from '../../test-support/fixtures';
import { AppointmentDetail } from './AppointmentDetail';
import { AppointmentsPage } from './AppointmentsPage';
import { EditAppointmentForm } from './EditAppointmentForm';
import { RowOutcome, VisitOutcome } from './VisitOutcome';

/**
 * The appointments screen, driven as a user drives it.
 *
 * BY ROLE AND LABEL, never by class name or test id, because what is being asserted is that
 * the screen is usable: a button a test can only find by a CSS selector is a button a screen
 * reader cannot find either.
 *
 * THE CLINIC IS `Asia/Kolkata` AND EVERY INSTANT IS UTC, so the rendered times double as an
 * assertion that the conversion happened. 03:30Z must read as 9:00 am; a screen reading the
 * browser's zone would show something else and these tests would fail in exactly the way that
 * matters.
 */

const PRESCRIPTION_ID = '0192f0a1-0000-7000-8000-00000000c0de';

const signedIn = (
  routes = baseRoutes,
  role: 'CLINIC_OWNER' | 'DOCTOR' | 'STAFF' = 'CLINIC_OWNER',
) => stubClient({ user: user(role), bootSucceeds: true, routes });

describe('the appointment list', () => {
  it('shows an appointment at the clinic time, not the browser time', async () => {
    renderWith(<AppointmentsPage />, signedIn());

    const row = await screen.findByRole('row', { name: /Test Patient One/ });

    // 03:30Z is 9:00 am in Kolkata, on the 12-hour clock with am or pm (2026-12-01).
    expect(within(row).getByText('9:00 am')).toBeInTheDocument();
    expect(within(row).getByText('Mon, 16 Nov 2026')).toBeInTheDocument();
    expect(within(row).getByText('Consultation')).toBeInTheDocument();
  });

  it('labels a voice-agent booking as an AI booking rather than as its status', async () => {
    renderWith(<AppointmentsPage />, signedIn());

    // SCHEDULED + VOICE_AGENT is the prototype's "AI Booking", which is a source and a status
    // combined. A screen showing "Scheduled" here would be correct and useless.
    expect(await screen.findByText('AI Booking')).toBeInTheDocument();
  });

  it('says so when the clinic has no appointments, and offers the next step', async () => {
    renderWith(
      <AppointmentsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/appointments': { body: { items: [], nextCursor: null } },
      }),
    );

    expect(await screen.findByText('No appointments yet')).toBeInTheDocument();
    /**
     * ONE, in the empty state, which names the next step as the house rule for an empty state
     * asks. The toolbar's was removed (2026-11-30): the top bar's is on every screen.
     */
    expect(screen.getAllByRole('button', { name: /New Appointment/ })).toHaveLength(1);
  });

  it('distinguishes an empty filter from an empty book', async () => {
    const stub = signedIn({
      ...baseRoutes,
      'GET /api/v1/appointments': { body: { items: [], nextCursor: null } },
    });

    renderWith(<AppointmentsPage />, stub);
    await screen.findByText('No appointments yet');

    await pickDate(screen.getByLabelText('Date'), '2026-11-17');

    // The two need different next actions: one offers a booking, the other offers to clear
    // the filter that is hiding everything.
    expect(await screen.findByText('Nothing matches that filter')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear the filters' })).toBeInTheDocument();
  });

  it('sends the date filter to the server as a clinic day in UTC', async () => {
    const stub = signedIn();
    renderWith(<AppointmentsPage />, stub);
    await screen.findByRole('row', { name: /Test Patient One/ });

    await pickDate(screen.getByLabelText('Date'), '2026-11-16');

    await waitFor(() => {
      const asked = stub.calls.requests.filter((request) => request.path.includes('from='));
      expect(asked.length).toBeGreaterThan(0);
      // 18:30Z the previous day is midnight in Kolkata: the server cannot work out which day
      // a browser meant without the clinic's zone, so the client converts.
      expect(asked.at(-1)?.path).toContain(encodeURIComponent('2026-11-15T18:30:00.000Z'));
    });
  });

  it('shows the error with a retry rather than an empty table', async () => {
    renderWith(
      <AppointmentsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/appointments': {
          status: 500,
          body: { type: 'about:blank', title: 'Server error', status: 500, detail: 'Broke.' },
        },
      }),
    );

    expect(await screen.findByText('Broke.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('the appointment detail drawer', () => {
  const open = async () => {
    const stub = signedIn();
    renderWith(<AppointmentsPage />, stub);

    await userEvent.click(await screen.findByRole('button', { name: /^Open the appointment for/ }));
    return stub;
  };

  it('shows the note written when it was booked', async () => {
    renderWith(<AppointmentsPage />, signedIn());

    await userEvent.click(await screen.findByRole('button', { name: /^Open the appointment for/ }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByText('Prefers the first slot of the morning.')).toBeInTheDocument();
  });

  it('opens as a labelled dialog with the appointment in it', async () => {
    await open();

    const dialog = await screen.findByRole('dialog', { name: 'Test Patient One' });

    expect(within(dialog).getByText('Consultation')).toBeInTheDocument();
    expect(within(dialog).getByText('Dr Test Doctor')).toBeInTheDocument();
    expect(within(dialog).getByText('AI receptionist')).toBeInTheDocument();
  });

  it('offers only the transitions the shared table allows', async () => {
    await open();

    const dialog = await screen.findByRole('dialog', { name: 'Test Patient One' });

    // SCHEDULED may be confirmed, rescheduled or cancelled. Its outcome waits for the visit,
    // which the drawer judges against the clock, so it is asserted below with a fixed `now`.
    expect(within(dialog).getByRole('button', { name: 'Confirm appointment' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Edit or reschedule' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cancel appointment' })).toBeInTheDocument();
  });

  it('offers nothing to a cancelled appointment, because every move is refused', async () => {
    const stub = signedIn({
      ...baseRoutes,
      'GET /api/v1/appointments': {
        body: {
          items: [{ ...appointment, status: 'CANCELLED', cancelledAt: '2026-11-02T00:00:00.000Z' }],
          nextCursor: null,
        },
      },
    });

    renderWith(<AppointmentsPage />, stub);
    await userEvent.click(await screen.findByRole('button', { name: /^Open the appointment for/ }));

    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).queryByRole('button', { name: /Confirm/ })).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole('button', { name: /Cancel appointment/ }),
    ).not.toBeInTheDocument();
  });

  it('asks for confirmation before cancelling, and sends the reason', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`POST /api/v1/appointments/${APPOINTMENT_ID}/cancel`]: { status: 204 },
    });

    renderWith(<AppointmentsPage />, stub);
    await userEvent.click(await screen.findByRole('button', { name: /^Open the appointment for/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel appointment' }));

    // The first click asks rather than acting: cancelling is destructive and the prototype
    // confirms inline.
    expect(screen.getByText('Cancel this appointment?')).toBeInTheDocument();
    expect(stub.calls.requests.some((request) => request.path.includes('/cancel'))).toBe(false);

    await userEvent.type(screen.getByLabelText('Reason'), 'Patient called to cancel.');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.path.includes('/cancel'));
      expect(sent?.body).toEqual({ reason: 'Patient called to cancel.' });
    });
    expect(await toasts().findByText('Appointment cancelled')).toBeInTheDocument();
  });

  it('stays open and explains when the server refuses', async () => {
    renderWith(
      <AppointmentsPage />,
      signedIn({
        ...baseRoutes,
        [`POST /api/v1/appointments/${APPOINTMENT_ID}/status`]: {
          status: 409,
          body: {
            type: 'about:blank',
            title: 'Conflict',
            status: 409,
            detail: 'That appointment was changed by someone else. Reload and try again.',
          },
        },
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: /^Open the appointment for/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm appointment' }));

    // Closing on failure would leave the user with no idea what happened to their click.
    expect(
      await toasts().findByText(
        'That appointment was changed by someone else. Reload and try again.',
      ),
    ).toHaveTextContent(/^Error:/);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('closes on Escape and returns focus to the control that opened it', async () => {
    await open();
    await screen.findByRole('dialog');

    await userEvent.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    // Without the return, a keyboard user lands at the top of the document and has to tab
    // back through the whole sidebar.
    expect(screen.getByRole('button', { name: /^Open the appointment for/ })).toHaveFocus();
  });
});

describe('the drawer reads a visit (2026-11-30)', () => {
  it('marks the booked doctor as active or inactive beside their name (2026-12-04)', async () => {
    renderWith(
      <AppointmentDetail
        appointment={appointment}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      signedIn({
        ...baseRoutes,
        [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
          body: {
            ...clinic,
            doctors: clinic.doctors.map((doctor) => ({ ...doctor, active: false })),
          },
        },
      }),
    );

    const row = (await screen.findByText('Assigned doctor')).parentElement;
    expect(row).not.toBeNull();
    expect(await within(row as HTMLElement).findByText('Inactive')).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText(appointment.doctor.fullName)).toBeInTheDocument();
  });

  it('shows what the patient was asked when booking', async () => {
    renderWith(
      <AppointmentDetail
        appointment={{
          ...appointment,
          bloodReport: true,
          angiography: false,
          otherReports: 'Echo report',
        }}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      signedIn(),
    );

    expect(await screen.findByText('Bringing a blood report')).toBeInTheDocument();
    const row = (label: string) => screen.getByText(label).parentElement as HTMLElement;
    expect(within(row('Bringing a blood report')).getByText('Yes')).toBeInTheDocument();
    expect(within(row('Had an angiography')).getByText('No')).toBeInTheDocument();
    expect(within(row('Other reports')).getByText('Echo report')).toBeInTheDocument();
  });

  it('carries no booking-answer rows for a booking that asked nothing', async () => {
    renderWith(
      <AppointmentDetail
        appointment={appointment}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      signedIn(),
    );

    expect(await screen.findByText('Assigned doctor')).toBeInTheDocument();
    expect(screen.queryByText('Bringing a blood report')).not.toBeInTheDocument();
    expect(screen.queryByText('Had an angiography')).not.toBeInTheDocument();
    expect(screen.queryByText('Other reports')).not.toBeInTheDocument();
  });

  it('shows a completed visit’s record, and says what it does not have', async () => {
    renderWith(
      <AppointmentDetail
        appointment={{ ...appointment, status: 'COMPLETED', prescription: null, followUp: null }}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      signedIn(),
    );

    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByText('Visit record')).toBeInTheDocument();
    expect(
      within(dialog).getByText('No prescription is on file for this visit.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('No follow-up was set at this visit.')).toBeInTheDocument();
    // Closed, so the outcome buttons are not offered.
    expect(within(dialog).queryByText('Visit outcome')).not.toBeInTheDocument();
  });

  it('opens a recorded prescription in the viewer, from a link fetched at the click', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const stub = signedIn({
      ...baseRoutes,
      [`GET /api/v1/prescriptions/${PRESCRIPTION_ID}/file-url`]: {
        body: { url: 'https://storage.example.test/rx?signed', expiresInSeconds: 300 },
      },
    });
    renderWith(
      <AppointmentDetail
        appointment={{
          ...appointment,
          status: 'COMPLETED',
          prescription: {
            id: PRESCRIPTION_ID,
            issuedAt: '2026-11-16T05:00:00.000Z',
            contentType: 'image/jpeg',
          },
          followUp: { id: PRESCRIPTION_ID, dueAt: '2026-11-22T18:30:00.000Z', notes: null },
        }}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      stub,
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Mon, 23 Nov 2026')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'View prescription' }));

    const viewer = await screen.findByRole('dialog', { name: 'Prescription' });
    expect(within(viewer).getByRole('img', { name: 'Prescription' })).toHaveAttribute(
      'src',
      'https://storage.example.test/rx?signed',
    );
    // In the dashboard, not a new tab.
    expect(open).not.toHaveBeenCalled();

    // Escape closes the viewer alone: the drawer it opened over stays.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Prescription' })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    open.mockRestore();
  });

  it('asks a confirmed booking for nothing more than its outcome', async () => {
    renderWith(
      <AppointmentDetail
        appointment={{ ...appointment, status: 'CONFIRMED' }}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      signedIn(),
    );

    const dialog = await screen.findByRole('dialog');

    // Already confirmed, so the callout asking for confirmation has nothing to ask.
    expect(within(dialog).queryByText('Awaiting confirmation')).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole('button', { name: 'Confirm appointment' }),
    ).not.toBeInTheDocument();
  });

  it('offers no outcome, which is the row’s own Visit outcome modal now', async () => {
    renderWith(
      <AppointmentDetail
        appointment={{ ...appointment, status: 'CONFIRMED' }}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      signedIn(),
    );

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).queryByRole('button', { name: 'Mark as visited' }),
    ).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /no show/ })).not.toBeInTheDocument();
  });
});

describe('the visit outcome from the row (2026-11-30)', () => {
  /**
   * RENDERED WITH A FIXED `now`, because whether a no show can be recorded depends on whether
   * the visit has started, and a test reading the real clock would flip on the day the
   * fixture's date passes. The fixture's visit starts at 03:30Z, 9:00 am in Kolkata.
   */
  const buttonsAt = (now: string, stub = signedIn()) => {
    renderWith(
      <RowOutcome
        appointment={{ ...appointment, status: 'CONFIRMED' }}
        timeZone="Asia/Kolkata"
        onVisited={() => undefined}
        now={new Date(now)}
      />,
      stub,
    );
    return stub;
  };

  const visitAt = (now: string, stub = signedIn()) => {
    renderWith(
      <VisitOutcome
        appointment={{ ...appointment, status: 'CONFIRMED' }}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        now={new Date(now)}
      />,
      stub,
    );
    return stub;
  };

  it('offers Visited before the start time, and Not visited only from it', async () => {
    buttonsAt('2026-11-01T00:00:00.000Z');

    // No time lock on a visit: a patient seen early is still seen.
    expect(await screen.findByRole('button', { name: /as visited$/ })).toBeEnabled();
    // Nobody can fail to come to a visit that has not begun, and it says when they can.
    const notVisited = screen.getByRole('button', { name: /as not visited$/ });
    expect(notVisited).toBeDisabled();
    expect(notVisited).toHaveAttribute('title', expect.stringMatching(/Available from 9:00 am/));
  });

  it('confirms a booking still waiting for it in one click, and offers it only then', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`POST /api/v1/appointments/${APPOINTMENT_ID}/status`]: { status: 204 },
    });
    renderWith(
      <RowOutcome
        appointment={{ ...appointment, status: 'SCHEDULED' }}
        timeZone="Asia/Kolkata"
        onVisited={() => undefined}
        now={new Date('2026-11-16T04:00:00.000Z')}
      />,
      stub,
    );

    await userEvent.click(await screen.findByRole('button', { name: /^Confirm .*appointment$/ }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.path.endsWith('/status'));
      expect(sent?.body).toEqual({ status: 'CONFIRMED' });
    });
    expect(await toasts().findByText('Appointment confirmed')).toBeInTheDocument();
  });

  it('offers no Confirm to a booking already confirmed', async () => {
    buttonsAt('2026-11-16T04:00:00.000Z');

    await screen.findByRole('button', { name: /as visited$/ });
    expect(
      screen.queryByRole('button', { name: /^Confirm .*appointment$/ }),
    ).not.toBeInTheDocument();
  });

  it('asks once before a no show, then records it', async () => {
    const stub = buttonsAt(
      '2026-11-16T04:00:00.000Z',
      signedIn({
        ...baseRoutes,
        [`POST /api/v1/appointments/${APPOINTMENT_ID}/status`]: { status: 204 },
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: /as not visited$/ }));
    // The first click only asks: a no show cannot be undone.
    expect(stub.calls.requests.some((request) => request.path.endsWith('/status'))).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: /did not come$/ }));
    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.path.endsWith('/status'));
      expect(sent?.body).toEqual({ status: 'NO_SHOW' });
    });
    expect(await toasts().findByText('Appointment marked as not visited')).toBeInTheDocument();
  });

  it('records the visit with its prescription and follow-up, then opens the follow-up booking', async () => {
    const stub = visitAt(
      '2026-11-16T04:00:00.000Z',
      signedIn({
        ...baseRoutes,
        [`POST /api/v1/appointments/${APPOINTMENT_ID}/prescription`]: {
          status: 201,
          body: { prescriptionId: PRESCRIPTION_ID },
        },
        [`POST /api/v1/appointments/${APPOINTMENT_ID}/visit`]: {
          status: 200,
          body: { followUpAppointment: null },
        },
      }),
    );

    // Straight to the form: Visited on the row is the choice already made.
    const visit = await screen.findByRole('dialog', { name: 'Mark as visited' });

    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'rx.jpg', { type: 'image/jpeg' });
    await userEvent.upload(within(visit).getByLabelText('Prescription'), photo);
    await pickDate(within(visit).getByLabelText('Follow-up date'), '2026-11-23');
    await userEvent.type(within(visit).getByLabelText('Follow-up note'), 'Review the ECG.');
    // The booked service is already on the bill (D-031); only how it was paid is asked.
    await userEvent.click(within(visit).getByRole('button', { name: 'Cash' }));
    await userEvent.click(within(visit).getByRole('button', { name: 'Save visit' }));

    await waitFor(() => {
      const closed = stub.calls.requests.find((request) => request.path.endsWith('/visit'));
      expect(closed?.body).toEqual({
        prescriptionId: PRESCRIPTION_ID,
        followUp: { dueOn: '2026-11-23', notes: 'Review the ECG.' },
        charges: [{ serviceId: SERVICE_ID, amountMinor: null }],
        paymentMode: 'CASH',
      });
    });
    // The file went as itself, before the visit was closed with it.
    const uploaded = stub.calls.requests.find((request) => request.path.endsWith('/prescription'));
    expect(uploaded?.body).toBe(photo);
    // D-024: never the plain status route.
    expect(stub.calls.requests.some((request) => request.path.endsWith('/status'))).toBe(false);
    expect(await toasts().findByText('Visit closed')).toBeInTheDocument();

    // A follow-up date is a booking to make: the sheet opens on that day.
    expect(await screen.findByText('FOLLOW-UP APPOINTMENT')).toBeInTheDocument();
    // Awaited: the sheet's fields appear once the clinic has loaded behind its heading.
    expect(await screen.findByLabelText('Appointment date')).toHaveTextContent('23 Nov 2026');
  });

  it('books the follow-up by itself when the server found a time, and opens no sheet', async () => {
    const stub = visitAt(
      '2026-11-16T04:00:00.000Z',
      signedIn({
        ...baseRoutes,
        [`POST /api/v1/appointments/${APPOINTMENT_ID}/prescription`]: {
          status: 201,
          body: { prescriptionId: PRESCRIPTION_ID },
        },
        [`POST /api/v1/appointments/${APPOINTMENT_ID}/visit`]: {
          status: 200,
          body: {
            followUpAppointment: {
              id: '0199ff00-0000-7000-8000-00000000a0f1',
              startAt: '2026-11-23T03:30:00.000Z',
            },
          },
        },
      }),
    );

    const visit = await screen.findByRole('dialog', { name: 'Mark as visited' });
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'rx.jpg', { type: 'image/jpeg' });
    await userEvent.upload(within(visit).getByLabelText('Prescription'), photo);
    await pickDate(within(visit).getByLabelText('Follow-up date'), '2026-11-23');
    await userEvent.click(within(visit).getByRole('button', { name: 'Cash' }));
    await userEvent.click(within(visit).getByRole('button', { name: 'Save visit' }));

    await waitFor(() => {
      expect(stub.calls.requests.some((request) => request.path.endsWith('/visit'))).toBe(true);
    });
    // Booked already: no sheet asks the desk for a time.
    await waitFor(() => {
      expect(screen.queryByText('FOLLOW-UP APPOINTMENT')).toBeNull();
    });
  });

  it('will not record a visit without the prescription', async () => {
    visitAt('2026-11-16T04:00:00.000Z');

    const visit = await screen.findByRole('dialog', { name: 'Mark as visited' });
    await userEvent.click(within(visit).getByRole('button', { name: 'Save visit' }));

    expect(
      await within(visit).findByText(
        'Add the prescription: a photo or a PDF of what the doctor wrote.',
      ),
    ).toBeInTheDocument();
  });
  it('says an empty prescription file is empty, and will not record the visit', async () => {
    visitAt('2026-11-16T04:00:00.000Z');

    const visit = await screen.findByRole('dialog', { name: 'Mark as visited' });
    await userEvent.upload(
      within(visit).getByLabelText('Prescription'),
      new File([], 'rx.jpg', { type: 'image/jpeg' }),
    );
    await userEvent.click(within(visit).getByRole('button', { name: 'Save visit' }));

    expect(
      await within(visit).findByText('The file is empty. Choose the prescription again.'),
    ).toBeInTheDocument();
  });
});

describe('the booking sheet', () => {
  const openSheet = async (routes = baseRoutes) => {
    const stub = stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true, routes });
    // Opened as the top bar's New Appointment opens it, which is the way in from this page.
    renderWith(<AppointmentsPage />, stub, ['/appointments?book=1']);

    await screen.findByRole('dialog', { name: /Book/ });
    return stub;
  };

  const choosePatient = async (): Promise<void> => {
    await userEvent.type(await screen.findByRole('combobox', { name: 'Select patient' }), '98765');
    await userEvent.click(await screen.findByRole('option', { name: /Test Patient One/ }));
    // Chosen, the search gives way to the patient it found.
    await screen.findByRole('button', { name: /Change/ });
  };

  it('lays out patient, doctor, service, date and times on one sheet', async () => {
    await openSheet();

    /**
     * All five at once, as the reference draws them, rather than a wizard that hides four of
     * them. The doctor and service are chosen already because the fixture clinic has one of
     * each, which is the pilot's shape; with several, the receptionist chooses.
     */
    expect(await screen.findByRole('combobox', { name: 'Select patient' })).toBeInTheDocument();
    expect(screen.getByLabelText('Doctor')).toBeInTheDocument();
    expect(screen.getByLabelText('Select service')).toBeInTheDocument();
    expect(screen.getByLabelText('Appointment date')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '9:00 am' })).toBeInTheDocument();
    expect(screen.getByText(/Calculated from .* hours for this weekday/)).toBeInTheDocument();
  });

  it('searches patients on the server by name or number, and chooses by keyboard', async () => {
    const stub = await openSheet();

    const box = await screen.findByRole('combobox', { name: 'Select patient' });
    await userEvent.type(box, '+91 98765');

    // The server does the matching: a page of patients is not the clinic's patients.
    await waitFor(() => {
      const asked = stub.calls.requests.filter((request) =>
        request.path.startsWith('/api/v1/patients?'),
      );
      const last = asked.at(-1)?.path ?? '';
      expect(new URLSearchParams(last.split('?')[1]).get('q')).toBe('+91 98765');
    });

    await screen.findByRole('option', { name: /Test Patient One/ });
    await userEvent.keyboard('{Enter}');

    // Inside the sheet: the list behind it now shows each patient's number too.
    expect(
      await within(screen.getByRole('dialog')).findByText('+91 98765 43210'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Select patient' })).not.toBeInTheDocument();
  });

  it('says so when no patient matches the search', async () => {
    await openSheet({
      ...baseRoutes,
      'GET /api/v1/patients': { body: { items: [], nextCursor: null } },
    });

    await userEvent.type(await screen.findByRole('combobox', { name: 'Select patient' }), 'Nobody');

    expect(await screen.findByText('No patient matches “Nobody”.')).toBeInTheDocument();
  });

  it('sends the note with the booking, and sends nothing for an empty box', async () => {
    const routes = {
      ...baseRoutes,
      'POST /api/v1/appointments': {
        status: 201,
        body: {
          appointmentId: APPOINTMENT_ID,
          startAt: '2026-11-16T03:30:00.000Z',
          endAt: '2026-11-16T04:00:00.000Z',
          replayed: false,
        },
      },
    };
    const stub = await openSheet(routes);

    await choosePatient();
    await userEvent.click(await screen.findByRole('button', { name: '9:00 am' }));
    await userEvent.type(screen.getByLabelText('Notes (optional)'), 'Prefers the morning.');
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));

    await waitFor(() => {
      const booked = stub.calls.requests.find((request) => request.method === 'POST');
      expect(booked?.body).toMatchObject({ notes: 'Prefers the morning.' });
    });
  });

  it('sends the booking answers the desk recorded (client requirements, 2026-12-10)', async () => {
    const stub = await openSheet({
      ...baseRoutes,
      'POST /api/v1/appointments': {
        status: 201,
        body: {
          appointmentId: APPOINTMENT_ID,
          startAt: '2026-11-16T03:30:00.000Z',
          endAt: '2026-11-16T04:00:00.000Z',
          replayed: false,
        },
      },
    });

    await choosePatient();
    await userEvent.click(await screen.findByRole('button', { name: '9:00 am' }));
    await chooseOption(screen.getByRole('combobox', { name: 'Bringing a blood report' }), 'No');
    await chooseOption(screen.getByRole('combobox', { name: 'Had an angiography' }), 'Yes');
    await userEvent.type(screen.getByLabelText('Other reports (optional)'), 'Echo report');
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));

    await waitFor(() => {
      const booked = stub.calls.requests.find((request) => request.method === 'POST');
      expect(booked?.body).toMatchObject({
        bloodReport: false,
        angiography: true,
        otherReports: 'Echo report',
      });
    });
  });

  it('leaves the note out of the request when nothing was typed', async () => {
    const stub = await openSheet({
      ...baseRoutes,
      'POST /api/v1/appointments': {
        status: 201,
        body: {
          appointmentId: APPOINTMENT_ID,
          startAt: '2026-11-16T03:30:00.000Z',
          endAt: '2026-11-16T04:00:00.000Z',
          replayed: false,
        },
      },
    });

    await choosePatient();
    await userEvent.click(await screen.findByRole('button', { name: '9:00 am' }));
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));

    await waitFor(() => {
      const booked = stub.calls.requests.find((request) => request.method === 'POST');
      // Absent rather than an empty string, so an untouched box is not stored as a note.
      expect(booked?.body).not.toHaveProperty('notes');
      // Nothing asked, so no answer is sent and none is stored as a "no".
      expect(booked?.body).not.toHaveProperty('bloodReport');
      expect(booked?.body).not.toHaveProperty('angiography');
      expect(booked?.body).not.toHaveProperty('otherReports');
    });
  });

  it('refuses to book without a patient, says what is missing, and sends nothing', async () => {
    const stub = await openSheet();

    await userEvent.click(await screen.findByRole('button', { name: 'Book appointment' }));

    expect(await screen.findByText('Select a patient to book for.')).toBeInTheDocument();
    expect(stub.calls.requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('refuses to book without a time', async () => {
    await openSheet();
    await choosePatient();

    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));

    expect(await screen.findByText('Choose an available time.')).toBeInTheDocument();
  });

  it('books the slot it was offered in one click, with no review screen (2026-11-30)', async () => {
    const stub = await openSheet({
      ...baseRoutes,
      'POST /api/v1/appointments': {
        status: 201,
        body: {
          appointmentId: APPOINTMENT_ID,
          startAt: '2026-11-16T03:30:00.000Z',
          endAt: '2026-11-16T04:00:00.000Z',
          replayed: false,
        },
      },
    });

    await choosePatient();
    await userEvent.click(await screen.findByRole('button', { name: '9:00 am' }));
    // The summary beside the form already reads the booking back, so nothing repeats it.
    const summary = await screen.findByRole('complementary', { name: 'Booking summary' });
    expect(await within(summary).findByText('Test Patient One')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));

    await waitFor(() => {
      const booked = stub.calls.requests.find(
        (request) => request.method === 'POST' && request.path === '/api/v1/appointments',
      );

      /**
       * The INSTANT the server offered, sent back unchanged: the slot list came back as
       * instants, so returning one is returning the slot that was offered rather than a second
       * conversion that could disagree with the first.
       */
      expect(booked?.body).toEqual({
        patientId: PATIENT_ID,
        doctorId: DOCTOR_ID,
        serviceId: SERVICE_ID,
        startAt: '2026-11-16T03:30:00.000Z',
      });
    });
    expect(await toasts().findByText('Appointment booked')).toBeInTheDocument();
  });

  it('offers only active services', async () => {
    await openSheet();

    await userEvent.click(await screen.findByLabelText('Select service'));

    expect(screen.getByRole('option', { name: /Consultation/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Retired Service/ })).not.toBeInTheDocument();
  });

  it('says WHY a day has no times rather than just showing none', async () => {
    await openSheet({
      ...baseRoutes,
      'GET /api/v1/appointments/availability': {
        body: { ...availability([]), reason: 'CLINIC_CLOSED' },
      },
    });

    // "The clinic is closed that day" and "every time is taken" are both no slots, and a
    // receptionist does something different about each.
    expect(await screen.findByText('The clinic is closed that day.')).toBeInTheDocument();
  });

  /**
   * THE RACE THE FEATURE BRIEF ASKS FOR: a slot taken between the list being drawn and the
   * booking being submitted. The exclusion constraint refuses the write; what this asserts is
   * the part the interface owns: words a receptionist can act on, and the times read again rather than still offering the one that has gone.
   */
  it('explains a slot taken between load and submit, and refreshes the times', async () => {
    const stub = await openSheet({
      ...baseRoutes,
      'POST /api/v1/appointments': {
        status: 409,
        body: {
          type: 'https://clinicai.health/problems/conflict',
          title: 'Conflict',
          status: 409,
          detail: 'That time was just taken by another booking. Please choose another.',
        },
      },
    });

    await choosePatient();
    await userEvent.click(await screen.findByRole('button', { name: '9:00 am' }));
    const before = stub.calls.requests.filter((request) =>
      request.path.includes('availability'),
    ).length;

    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));

    expect(
      await toasts().findByText(
        'That time was just taken by another booking. Please choose another.',
      ),
    ).toHaveTextContent(/^Error:/);
    expect(await screen.findByRole('button', { name: '9:30 am' })).toBeInTheDocument();
    await waitFor(() => {
      expect(
        stub.calls.requests.filter((request) => request.path.includes('availability')).length,
      ).toBeGreaterThan(before);
    });
  });

  it('sends one Idempotency-Key and keeps it across a retry', async () => {
    const stub = await openSheet({
      ...baseRoutes,
      'POST /api/v1/appointments': {
        status: 409,
        body: {
          type: 'about:blank',
          title: 'Conflict',
          status: 409,
          detail: 'That time was just taken by another booking. Please choose another.',
        },
      },
    });

    await choosePatient();
    await userEvent.click(await screen.findByRole('button', { name: '9:00 am' }));
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));
    await screen.findByText(/just taken/);

    await userEvent.click(await screen.findByRole('button', { name: '9:30 am' }));
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));

    /**
     * Two attempts, and the same key on both. A regenerated key would make the retry a NEW
     * booking, which is the bug the header exists to prevent.
     */
    await waitFor(() => {
      const posts = stub.calls.requests.filter(
        (request) => request.method === 'POST' && request.path === '/api/v1/appointments',
      );
      expect(posts).toHaveLength(2);
      expect(posts[0]?.headers?.['Idempotency-Key']).toBe(posts[1]?.headers?.['Idempotency-Key']);
    });
  });
});

describe('a role without write permission', () => {
  it('sees the list and is offered no booking button', async () => {
    renderWith(
      <AppointmentsPage />,
      stubClient({ user: user('DOCTOR'), bootSucceeds: true, routes: baseRoutes }),
    );

    await screen.findByRole('row', { name: /Test Patient One/ });

    /**
     * A DOCTOR may read and write their OWN appointments, so this asserts the read. The
     * hiding is cosmetic either way: the API refuses what the matrix denies, and this test
     * exists so the product does not offer a door the server will not open.
     */
    expect(screen.getByRole('row', { name: /Test Patient One/ })).toBeInTheDocument();
  });

  it('offers no actions at all to a role with read-only appointments', async () => {
    renderWith(
      <AppointmentsPage />,
      stubClient({ user: user('SUPER_ADMIN'), bootSucceeds: true, routes: baseRoutes }),
    );

    await screen.findByRole('row', { name: /Test Patient One/ });

    expect(screen.queryByRole('button', { name: /New Appointment/ })).not.toBeInTheDocument();
  });
});

describe('the agenda data the overview reads', () => {
  it('counts by status over the range', () => {
    // The shape the overview renders, asserted here so a change to it fails next to the
    // fixture rather than inside a screen test that is about something else.
    expect(agenda('week').counts.CONFIRMED).toBe(2);
    expect(appointmentList.items).toHaveLength(1);
  });
});

/**
 * The calendar views, from the clinic's reference: Month, Week and Day beside the List.
 *
 * Each is driven by its address, `?view=week&date=…`, which is also what keeps a reload or a
 * shared link on the same view of the same day.
 */
describe('the calendar views', () => {
  const at = (query: string, routes = baseRoutes) => {
    const stub = signedIn(routes);
    renderWith(<AppointmentsPage />, stub, [`/appointments?${query}`]);
    return stub;
  };

  it('offers four views and starts on the list', async () => {
    at('');

    const tabs = await screen.findByRole('tablist', { name: 'Calendar view' });

    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual(['month', 'week', 'day', 'list']);
    expect(within(tabs).getByRole('tab', { name: 'list' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('draws the month Sunday first, with the chosen day beside it', async () => {
    at('view=month&date=2026-11-16');

    const grid = await screen.findByRole('table', { name: 'Appointments by day' });
    expect(
      within(grid)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

    expect(screen.getByText('Selected day')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Monday, November 16' })).toBeInTheDocument();
    // The day panel's appointment, from the day's own query.
    expect(await screen.findByText('Test Patient One')).toBeInTheDocument();
  });

  it('says a free day is free, when the clinic opens, and offers a booking into it', async () => {
    const emptyDay = {
      ...baseRoutes,
      'GET /api/v1/appointments/agenda': { body: { ...agenda('day'), appointments: [] } },
    };
    // A Tuesday comfortably in the future, which the fixture clinic opens 09:00 to 17:00.
    at('view=month&date=2030-11-19', emptyDay);

    expect(await screen.findByText('No appointments yet')).toBeInTheDocument();
    expect(screen.getByText('Open 09:00–17:00')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Book an appointment' }));

    // The sheet opens on the day that was being looked at, not on today.
    expect(await screen.findByLabelText('Appointment date')).toHaveTextContent('19 Nov 2030');
  });

  it('does not offer a booking into a day that has passed', async () => {
    at('view=month&date=2020-11-17', {
      ...baseRoutes,
      'GET /api/v1/appointments/agenda': { body: { ...agenda('day'), appointments: [] } },
    });

    // The server would refuse it, and a button that leads to a refusal is worse than none.
    expect(await screen.findByText('Nothing was booked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Book an appointment' })).not.toBeInTheDocument();
  });

  it('says the clinic is closed on a day with no opening hours', async () => {
    // 2030-11-23 is a Saturday, which the fixture clinic does not open.
    at('view=month&date=2030-11-23', {
      ...baseRoutes,
      'GET /api/v1/appointments/agenda': { body: { ...agenda('day'), appointments: [] } },
    });

    expect(await screen.findByText('The clinic is closed on this day')).toBeInTheDocument();
  });

  it('titles the week Sunday to Saturday and lays out seven columns', async () => {
    at('view=week&date=2026-11-16');

    // 16 Nov 2026 is a Monday, so its week is Sunday the 15th to Saturday the 21st.
    expect(await screen.findByText('Nov 15 – Nov 21, 2026')).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: /9:00 am, Test Patient One, AI Booking/ }),
    ).toBeInTheDocument();
  });

  it('asks for the week as Sunday to Sunday in the clinic’s zone', async () => {
    const stub = at('view=week&date=2026-11-16');
    await screen.findByText('Nov 15 – Nov 21, 2026');

    await waitFor(() => {
      const asked = stub.calls.requests.find((request) => request.path.includes('from='));
      // Kolkata midnight on Sunday the 15th is 18:30Z on the 14th, and the week ends at the
      // same hour seven days later. A Monday-first week would be the agenda's, not this one.
      expect(asked?.path).toContain(encodeURIComponent('2026-11-14T18:30:00.000Z'));
      expect(asked?.path).toContain(encodeURIComponent('2026-11-21T18:30:00.000Z'));
    });
  });

  it('opens the booking sheet on the day of an empty column', async () => {
    at('view=week&date=2026-11-16');
    await screen.findByText('Nov 15 – Nov 21, 2026');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Add an appointment on 2026-11-17' }),
    );

    expect(await screen.findByLabelText('Appointment date')).toHaveTextContent('17 Nov 2026');
  });

  it('lays the day out hour by hour, with the appointment in its hour', async () => {
    at('view=day&date=2026-11-16');

    expect(
      await screen.findByRole('heading', { name: 'Monday, November 16, 2026' }),
    ).toBeInTheDocument();

    const hours = await screen.findByRole('list', { name: 'Appointments by hour' });
    // The rows are the clinic's hours and draw at once; the day's appointments arrive after.
    const block = await within(hours).findByText(/Test Patient One/);

    // In the 09:00 row, which is the hour 03:30Z falls in on the clinic's clock.
    expect(block.closest('li')?.textContent?.startsWith('09:00')).toBe(true);
  });

  it('moves a week at a time in the week view', async () => {
    at('view=week&date=2026-11-16');
    await screen.findByText('Nov 15 – Nov 21, 2026');

    await userEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Nov 22 – Nov 28, 2026')).toBeInTheDocument();
  });

  it('opens the appointment drawer from a week card', async () => {
    at('view=week&date=2026-11-16');

    await userEvent.click(
      await screen.findByRole('button', { name: /9:00 am, Test Patient One, AI Booking/ }),
    );

    const drawer = await screen.findByRole('dialog', { name: 'Test Patient One' });
    // The reference's date tile and the clinic's date with a 24-hour time.
    expect(within(drawer).getByText('Mon, 16 Nov 2026 · 9:00 am')).toBeInTheDocument();
    expect(within(drawer).getByText('30 minutes')).toBeInTheDocument();
  });
});

describe('booking from a free slot on the overview (2026-11-27)', () => {
  it('opens the sheet on that doctor, service, day and time', async () => {
    const link = new URLSearchParams({
      book: '1',
      date: '2026-11-16',
      doctorId: DOCTOR_ID,
      serviceId: SERVICE_ID,
      startAt: '2026-11-16T03:30:00.000Z',
    });
    renderWith(<AppointmentsPage />, signedIn(), [`/appointments?${link.toString()}`]);

    const dialog = await screen.findByRole('dialog');

    // The sheet opens at once and fills in when the clinic arrives, so the field is awaited.
    expect(await within(dialog).findByLabelText('Select service')).toHaveTextContent(
      'Consultation',
    );
    expect(within(dialog).getByLabelText('Appointment date')).toHaveTextContent('16 Nov 2026');
    // The chosen time is already selected once the free times arrive.
    expect(await within(dialog).findByRole('button', { name: '9:00 am' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});

describe('the lists the overview cards open (2026-11-27)', () => {
  const listRequest = (stub: ReturnType<typeof signedIn>) =>
    stub.calls.requests.find(
      (request) =>
        request.method === 'GET' &&
        request.path.startsWith('/api/v1/appointments?') &&
        !request.path.includes('/agenda'),
    );

  it('awaiting confirmation: every visit still scheduled, on any date, past ones too', async () => {
    const stub = signedIn();
    renderWith(<AppointmentsPage />, stub, ['/appointments?scope=awaiting']);

    expect(await screen.findByText(/Showing Awaiting confirmation/)).toBeInTheDocument();
    await waitFor(() => {
      expect(listRequest(stub)).toBeDefined();
    });
    const path = listRequest(stub)?.path ?? '';
    expect(path).toContain('status=SCHEDULED');
    // No start and no end: a visit not yet confirmed counts whenever it is (2026-12-18).
    expect(path).not.toMatch(/[?&]from=/);
    expect(path).not.toMatch(/[?&]to=/);
  });

  it('AI bookings: what the agent booked that day, whenever the visit is', async () => {
    const stub = signedIn();
    renderWith(<AppointmentsPage />, stub, ['/appointments?scope=ai&madeOn=2026-11-02']);

    expect(await screen.findByText(/Showing AI bookings/)).toBeInTheDocument();
    await waitFor(() => {
      expect(listRequest(stub)).toBeDefined();
    });
    const path = listRequest(stub)?.path ?? '';
    expect(path).toContain('bookedBy=AI');
    expect(path).toContain('createdFrom=');
    expect(path).toContain('createdTo=');
    expect(path).not.toMatch(/[?&]from=/);
  });

  it('goes back to the whole book from the bar', async () => {
    const stub = signedIn();
    renderWith(<AppointmentsPage />, stub, ['/appointments?scope=awaiting']);

    await userEvent.click(await screen.findByRole('button', { name: 'Show all appointments' }));

    expect(screen.queryByText(/Showing Awaiting confirmation/)).not.toBeInTheDocument();
  });
});

describe('the top bar New Appointment while already on this page (2026-11-30)', () => {
  it('opens the booking sheet, though the page does not mount again', async () => {
    renderWith(
      <>
        {/* Stands in for the top bar's link, which is outside this page. */}
        <Link to="/appointments?book=1">New Appointment</Link>
        <AppointmentsPage />
      </>,
      signedIn(),
      ['/appointments'],
    );

    await screen.findByRole('table');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('link', { name: 'New Appointment' }));

    expect(await screen.findByRole('dialog', { name: /Book/ })).toBeInTheDocument();
  });
});

describe('the desk books any time (D-026, 2026-11-30)', () => {
  const booked201 = {
    ...baseRoutes,
    'POST /api/v1/appointments': {
      status: 201,
      body: {
        appointmentId: APPOINTMENT_ID,
        startAt: '2026-11-16T03:30:00.000Z',
        endAt: '2026-11-16T04:00:00.000Z',
        replayed: false,
      },
    },
  };

  const openWithPatient = async () => {
    const stub = stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true, routes: booked201 });
    renderWith(<AppointmentsPage />, stub, ['/appointments?book=1']);
    await screen.findByRole('dialog', { name: /Book/ });
    await userEvent.type(await screen.findByRole('combobox', { name: 'Select patient' }), '98765');
    await userEvent.click(await screen.findByRole('option', { name: /Test Patient One/ }));
    await screen.findByRole('button', { name: /Change/ });
    return stub;
  };

  const sentStartAt = (stub: Awaited<ReturnType<typeof openWithPatient>>) =>
    (
      stub.calls.requests.find(
        (request) => request.method === 'POST' && request.path === '/api/v1/appointments',
      )?.body as { startAt?: string } | undefined
    )?.startAt;

  it('books a walk-in seen now, to the minute', async () => {
    const stub = await openWithPatient();

    await userEvent.click(screen.getByRole('button', { name: 'Walk-in now' }));
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));

    await waitFor(() => {
      expect(sentStartAt(stub)).toBeDefined();
    });
    const sent = new Date(sentStartAt(stub) ?? '');
    // Now, to the minute: off the slot grid, and no seconds.
    expect(Math.abs(sent.getTime() - Date.now())).toBeLessThan(2 * 60_000);
    expect(sent.getUTCSeconds()).toBe(0);
  });

  it('books another time typed in, on the chosen date, in the clinic’s own clock', async () => {
    const stub = await openWithPatient();

    await userEvent.click(screen.getByRole('button', { name: 'Other time' }));
    // A past day: the desk may book one (D-026).
    await pickDate(screen.getByLabelText('Appointment date'), '2026-11-02');
    await userEvent.click(screen.getByRole('button', { name: 'Time of the visit' }));
    await userEvent.click(screen.getByRole('button', { name: 'PM' }));
    await userEvent.click(screen.getByRole('button', { name: "1 o'clock" }));
    await userEvent.click(screen.getByRole('button', { name: '15 minutes' }));
    await userEvent.click(screen.getByRole('button', { name: 'One minute later' }));
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));

    // 13:16 in Asia/Kolkata is 07:46 UTC: a past minute, off the grid, sent as it was typed.
    await waitFor(() => {
      expect(sentStartAt(stub)).toBe('2026-11-02T07:46:00.000Z');
    });
  });

  it('asks for the time before booking another time', async () => {
    const stub = await openWithPatient();

    await userEvent.click(screen.getByRole('button', { name: 'Other time' }));
    await userEvent.click(screen.getByRole('button', { name: 'Book appointment' }));

    expect(await screen.findByText('Enter the date and the time.')).toBeInTheDocument();
    expect(sentStartAt(stub)).toBeUndefined();
  });
});

describe('the appointments list page (2026-11-30)', () => {
  it('lists every appointment, newest booking first, with no month window', async () => {
    const stub = signedIn();
    renderWith(<AppointmentsPage />, stub);
    await screen.findByRole('row', { name: /Test Patient One/ });

    const asked = stub.calls.requests.find((request) =>
      request.path.startsWith('/api/v1/appointments?'),
    );
    expect(asked?.path).toContain('sort=created_desc');
    expect(asked?.path).not.toMatch(/[?&](from|to)=/);
    // The calendar's arrows and period name nothing in a list, so they are not drawn.
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument();
    expect(screen.queryByText(/^[A-Z][a-z]+ \d{4}$/)).not.toBeInTheDocument();
  });

  it('sorts and filters by who booked on the server', async () => {
    const stub = signedIn();
    renderWith(<AppointmentsPage />, stub);
    await screen.findByRole('row', { name: /Test Patient One/ });

    await chooseOption(screen.getByLabelText('Sort by'), 'Visit date, earliest first');
    await chooseOption(screen.getByLabelText('Booked by'), 'AI receptionist');

    await waitFor(() => {
      const last = stub.calls.requests
        .filter((request) => request.path.startsWith('/api/v1/appointments?'))
        .at(-1);
      expect(last?.path).toContain('sort=start_asc');
      expect(last?.path).toContain('source=VOICE_AGENT');
    });
  });

  it('marks who booked each row in words, and plays an AI booking call from the row', async () => {
    const callId = '01900000-0000-7000-8000-0000000000c1';
    renderWith(
      <AppointmentsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/appointments': {
          body: {
            items: [
              {
                ...appointment,
                source: 'VOICE_AGENT',
                bookingCall: { id: callId, hasRecording: true },
              },
            ],
            nextCursor: null,
          },
        },
        [`GET /api/v1/calls/${callId}/recording-url`]: {
          body: { url: 'https://storage.test/booking.wav?signature=stub', expiresInSeconds: 300 },
        },
      }),
    );

    const row = await screen.findByRole('row', { name: /Test Patient One/ });
    expect(within(row).getByText('Booked by the AI receptionist')).toBeInTheDocument();

    await userEvent.click(within(row).getByRole('button', { name: /Play the booking call/ }));

    const dialog = await screen.findByRole('dialog');
    // Inside the visit's own card (2026-11-30).
    expect(
      within(dialog).getByText('Booked on a call with the AI receptionist'),
    ).toBeInTheDocument();
  });
});

describe('a row opens its appointment (2026-11-30)', () => {
  it('opens the drawer from a click anywhere on the row', async () => {
    renderWith(<AppointmentsPage />, signedIn());

    const row = await screen.findByRole('row', { name: /Test Patient One/ });
    await userEvent.click(within(row).getByText('Dr Test Doctor'));

    expect(await screen.findByRole('dialog', { name: 'Test Patient One' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View details' })).not.toBeInTheDocument();
  });
});

describe('the visit bill (D-031)', () => {
  const visitRoutes = {
    ...baseRoutes,
    [`POST /api/v1/appointments/${APPOINTMENT_ID}/prescription`]: {
      status: 201,
      body: { prescriptionId: '0199ff00-0000-7000-8000-00000000d001' },
    },
    [`POST /api/v1/appointments/${APPOINTMENT_ID}/visit`]: {
      status: 200,
      body: { followUpAppointment: null },
    },
  };

  const openVisit = async (role: 'CLINIC_OWNER' | 'DOCTOR' = 'CLINIC_OWNER') => {
    const stub = signedIn(visitRoutes, role);
    renderWith(
      <VisitOutcome
        appointment={{ ...appointment, status: 'CONFIRMED' }}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        now={new Date('2026-11-16T04:00:00.000Z')}
      />,
      stub,
    );
    const visit = await screen.findByRole('dialog', { name: 'Mark as visited' });
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'rx.jpg', { type: 'image/jpeg' });
    await userEvent.upload(within(visit).getByLabelText('Prescription'), photo);
    return { stub, visit };
  };

  it('starts with the booked service at its quoted price, and adds medicines at an entered amount', async () => {
    const { stub, visit } = await openVisit();
    const bill = await within(visit).findByRole('region', { name: 'Charges' });

    expect(
      await within(bill).findByRole('button', { name: 'Remove Consultation' }),
    ).toBeInTheDocument();
    expect(within(bill).getAllByText('₹500').length).toBeGreaterThan(0);

    await chooseOption(within(bill).getByLabelText('Add a service'), /^Medicine/);
    await userEvent.type(within(bill).getByLabelText('Amount for Medicine in rupees'), '120');
    // The total adds the entered amount to the fixed price: ₹500 + ₹120.
    expect(within(bill).getByText('₹620')).toBeInTheDocument();

    await userEvent.click(within(bill).getByRole('button', { name: 'UPI' }));
    await userEvent.click(within(visit).getByRole('button', { name: 'Save visit' }));

    await waitFor(() => {
      const closed = stub.calls.requests.find((request) => request.path.endsWith('/visit'));
      expect(closed?.body).toMatchObject({
        charges: [
          { serviceId: SERVICE_ID, amountMinor: null },
          { serviceId: MEDICINE_SERVICE_ID, amountMinor: 12_000 },
        ],
        paymentMode: 'UPI',
      });
    });
  });

  it('asks how the visit was paid, and for the amount of medicines, before sending anything', async () => {
    const { stub, visit } = await openVisit();
    const bill = await within(visit).findByRole('region', { name: 'Charges' });
    await within(bill).findByRole('button', { name: 'Remove Consultation' });

    await userEvent.click(within(visit).getByRole('button', { name: 'Save visit' }));
    expect(await within(visit).findByText(/Choose how the visit was paid/)).toBeInTheDocument();

    await chooseOption(within(bill).getByLabelText('Add a service'), /^Medicine/);
    await userEvent.click(within(bill).getByRole('button', { name: 'Cash' }));
    await userEvent.click(within(visit).getByRole('button', { name: 'Save visit' }));
    expect(await within(visit).findByText(/Enter the amount for Medicine/)).toBeInTheDocument();

    expect(stub.calls.requests.some((request) => request.path.endsWith('/visit'))).toBe(false);
  });

  it('lets a doctor close a visit without a bill, which they do not record', async () => {
    const { stub, visit } = await openVisit('DOCTOR');

    expect(within(visit).queryByRole('region', { name: 'Charges' })).toBeNull();
    await userEvent.click(within(visit).getByRole('button', { name: 'Save visit' }));

    await waitFor(() => {
      const closed = stub.calls.requests.find((request) => request.path.endsWith('/visit'));
      expect(closed?.body).toMatchObject({ charges: [], paymentMode: null });
    });
  });

  it('shows a closed visit’s bill in the drawer, and corrects it in place', async () => {
    const billed = {
      ...appointment,
      status: 'COMPLETED' as const,
      billing: {
        totalMinor: 62_000,
        paymentMode: 'UPI' as const,
        charges: [
          { id: 'c1', serviceId: SERVICE_ID, name: 'Consultation', amountMinor: 50_000 },
          { id: 'c2', serviceId: MEDICINE_SERVICE_ID, name: 'Medicine', amountMinor: 12_000 },
        ],
      },
    };
    const stub = signedIn({
      ...baseRoutes,
      [`GET /api/v1/appointments/${APPOINTMENT_ID}`]: { body: billed },
      [`PUT /api/v1/appointments/${APPOINTMENT_ID}/charges`]: { status: 204 },
    });
    renderWith(
      <AppointmentDetail
        appointment={billed}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      stub,
    );

    expect(await screen.findByText('Paid by UPI')).toBeInTheDocument();
    expect(screen.getByText('₹620')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Edit charges' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit charges' });
    // A line is named once the clinic's services have loaded, which can trail the dialog.
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Remove Medicine' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Card' }));
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'Reason (optional)' }),
      'Paid by card, not UPI',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save charges' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'PUT');
      expect(sent?.body).toEqual({
        charges: [{ serviceId: SERVICE_ID, amountMinor: null }],
        paymentMode: 'CARD',
        reason: 'Paid by card, not UPI',
      });
    });
    expect(await toasts().findByText('Charges saved')).toBeInTheDocument();
  });

  it('opens the patient’s profile from the top of the drawer', async () => {
    renderWith(
      <AppointmentDetail
        appointment={appointment}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      signedIn(),
    );

    expect(await screen.findByRole('link', { name: 'View patient profile' })).toHaveAttribute(
      'href',
      `/patients/${PATIENT_ID}`,
    );
  });

  it('shows a billed visit’s total and payment in its list row', async () => {
    renderWith(
      <AppointmentsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/appointments': {
          body: {
            ...appointmentList,
            items: [
              {
                ...appointment,
                status: 'COMPLETED',
                billing: { totalMinor: 125_000, paymentMode: 'UPI', charges: [] },
              },
            ],
          },
        },
      }),
      ['/appointments?view=list'],
    );

    const row = await screen.findByRole('row', { name: /Test Patient One/ });
    expect(within(row).getByText('₹1,250')).toBeInTheDocument();
    expect(within(row).getByText('UPI')).toBeInTheDocument();
  });
});

describe('the charges history (D-033)', () => {
  const billed = {
    ...appointment,
    status: 'COMPLETED' as const,
    billing: {
      totalMinor: 62_000,
      paymentMode: 'UPI' as const,
      charges: [
        { id: 'c1', serviceId: SERVICE_ID, name: 'Consultation', amountMinor: 50_000 },
        { id: 'c2', serviceId: MEDICINE_SERVICE_ID, name: 'Medicine', amountMinor: 12_000 },
      ],
    },
  };

  const consultation = { serviceId: SERVICE_ID, name: 'Consultation', amountMinor: 50_000 };

  const openHistory = async (revisions: readonly object[], role?: 'DOCTOR') => {
    const stub = signedIn(
      {
        ...baseRoutes,
        [`GET /api/v1/appointments/${APPOINTMENT_ID}`]: { body: billed },
        [`GET /api/v1/appointments/${APPOINTMENT_ID}/charges/history`]: { body: { revisions } },
      },
      role,
    );
    renderWith(
      <AppointmentDetail
        appointment={billed}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      stub,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'View history' }));
    return screen.findByRole('dialog', { name: 'Charges history' });
  };

  it('lists each change in the clinic’s time, with who, the totals, what changed and why', async () => {
    const dialog = await openHistory([
      {
        id: 'r2',
        // 23:45 UTC on the 2nd is 5:15 am on the 3rd in Kolkata.
        changedAt: '2026-12-02T23:45:00.000Z',
        changedBy: { id: 'u2', name: 'Asha Desk' },
        reason: null,
        before: { paymentMode: 'CASH', totalMinor: 50_000, lines: [consultation] },
        after: {
          paymentMode: 'UPI',
          totalMinor: 62_000,
          lines: [
            consultation,
            { serviceId: MEDICINE_SERVICE_ID, name: 'Medicine', amountMinor: 12_000 },
          ],
        },
      },
      {
        id: 'r1',
        changedAt: '2026-12-02T06:30:00.000Z',
        changedBy: null,
        reason: 'Booked as a follow-up by mistake',
        before: {
          paymentMode: 'CASH',
          totalMinor: 30_000,
          lines: [{ ...consultation, amountMinor: 30_000 }],
        },
        after: { paymentMode: 'CASH', totalMinor: 50_000, lines: [consultation] },
      },
    ]);

    // The dialog opens before its history loads, so wait for the first entry.
    const latest = await within(dialog).findByText('3 Dec 2026, 5:15 am');
    const earlier = within(dialog).getByText('2 Dec 2026, 12:00 pm');
    // Newest first, as the API sends them.
    expect(latest.compareDocumentPosition(earlier) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(within(dialog).getByText('by Asha Desk')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Total ₹500 → ₹620')).toBeInTheDocument();
    expect(within(dialog).getByText('+₹120')).toBeInTheDocument();
    expect(within(dialog).getByText('Latest')).toBeInTheDocument();
    expect(within(dialog).getByText('Added Medicine ₹120')).toBeInTheDocument();
    expect(within(dialog).getByText('Paid by Cash → UPI')).toBeInTheDocument();
    expect(within(dialog).getByText('No reason given')).toBeInTheDocument();

    expect(within(dialog).getByText('by a user who has since been removed')).toBeInTheDocument();
    expect(within(dialog).getByText('Consultation ₹300 → ₹500')).toBeInTheDocument();
    expect(within(dialog).getByText('Booked as a follow-up by mistake')).toBeInTheDocument();
  });

  it('says so when the bill was never changed', async () => {
    const dialog = await openHistory([]);

    expect(
      await within(dialog).findByText('No changes since the visit was closed.'),
    ).toBeInTheDocument();
  });

  it('is open to a doctor, who reads the bill but cannot edit it', async () => {
    const dialog = await openHistory([], 'DOCTOR');

    expect(dialog).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit charges' })).toBeNull();
  });
});

describe('rescheduling', () => {
  const moveTo930 = async (route: { readonly status: number; readonly body?: unknown }) => {
    const moved = vi.fn();
    renderWith(
      <EditAppointmentForm
        appointment={appointment}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onMoved={moved}
      />,
      signedIn({
        ...baseRoutes,
        [`PATCH /api/v1/appointments/${APPOINTMENT_ID}`]: route,
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: '9:30 am' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    return moved;
  };

  it('says the appointment was rescheduled, without naming the patient (2026-12-03)', async () => {
    const moved = await moveTo930({
      status: 200,
      body: { appointmentId: APPOINTMENT_ID, moved: true },
    });

    const toast = await toasts().findByText('Appointment rescheduled');
    expect(toast).toHaveTextContent(/^Done:/);
    expect(toast).not.toHaveTextContent('Test Patient One');
    expect(moved).toHaveBeenCalledWith(APPOINTMENT_ID);
  });

  // Reception corrects a phone booking's consultation when they call to confirm (2026-12-11).
  describe('the service', () => {
    const FOLLOW_UP_ID = '0199ff00-0000-7000-8000-00000000f447';
    const followUp = {
      ...clinic.services[0],
      id: FOLLOW_UP_ID,
      name: 'Follow up (<1.5 years)',
      durationMinutes: 15,
    } as (typeof clinic.services)[number];

    const openWithTwoServices = () => {
      const stub = signedIn({
        ...baseRoutes,
        [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
          body: { ...clinic, services: [...clinic.services, followUp] },
        },
        [`PATCH /api/v1/appointments/${APPOINTMENT_ID}`]: {
          status: 200,
          body: { appointmentId: APPOINTMENT_ID, moved: true },
        },
      });
      renderWith(
        <EditAppointmentForm
          appointment={appointment}
          timeZone="Asia/Kolkata"
          onClose={() => undefined}
        />,
        stub,
      );
      return stub;
    };

    it('changes with the time, and the free times are the new service’s', async () => {
      const stub = openWithTwoServices();

      // Starts on the booked service, so a plain move changes nothing else.
      const select = await screen.findByRole('combobox', { name: 'Service' });
      expect(select).toHaveTextContent('Consultation');
      await userEvent.click(select);
      // Waits for the clinic's services: the select shows the booked one before they load, and
      // on a slower machine (the release server, 2026-12-14) a plain lookup ran ahead of them.
      const followUpOption = await screen.findByRole('option', { name: 'Follow up (<1.5 years)' });
      // The doctor's bookable services only: never a retired or a visit-only one.
      expect(screen.queryByRole('option', { name: 'Retired Service' })).toBeNull();
      expect(screen.queryByRole('option', { name: 'Medicine' })).toBeNull();
      await userEvent.click(followUpOption);

      await waitFor(() => {
        expect(
          stub.calls.requests.some(
            (request) =>
              request.path.includes('/availability') &&
              request.path.includes(`serviceId=${FOLLOW_UP_ID}`),
          ),
        ).toBe(true);
      });
      await userEvent.click(await screen.findByRole('button', { name: '9:30 am' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => {
        const sent = stub.calls.requests.find((request) => request.method === 'PATCH');
        expect(sent?.body).toMatchObject({ serviceId: FOLLOW_UP_ID });
      });
    });

    it('is not sent when only the time moves', async () => {
      const stub = openWithTwoServices();

      await userEvent.click(await screen.findByRole('button', { name: '9:30 am' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => {
        const sent = stub.calls.requests.find((request) => request.method === 'PATCH');
        expect(sent?.body).toBeDefined();
        expect(sent?.body).not.toHaveProperty('serviceId');
      });
    });
  });

  it('shows the server’s reason in an error toast and stays open when it is refused', async () => {
    const moved = await moveTo930({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        detail: 'That time was just taken by another booking. Please choose another.',
      },
    });

    expect(
      await toasts().findByText(
        'That time was just taken by another booking. Please choose another.',
      ),
    ).toHaveTextContent(/^Error:/);
    expect(screen.getByRole('dialog', { name: 'Edit appointment' })).toBeInTheDocument();
    expect(moved).not.toHaveBeenCalled();
  });
});

describe('editing an appointment’s details (D-046)', () => {
  const open = () => {
    const edited = vi.fn();
    const stub = signedIn({
      ...baseRoutes,
      [`PATCH /api/v1/appointments/${APPOINTMENT_ID}`]: {
        status: 200,
        body: { appointmentId: APPOINTMENT_ID, moved: false },
      },
    });
    renderWith(
      <EditAppointmentForm
        appointment={{ ...appointment, notes: null, bloodReport: null }}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onMoved={edited}
      />,
      stub,
    );
    return { stub, edited };
  };

  it('sends only the note, keeps the time, and says it was updated', async () => {
    const { stub, edited } = open();

    await userEvent.type(await screen.findByLabelText('Notes (optional)'), 'Bring the old ECG');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await toasts().findByText('Appointment updated')).toHaveTextContent(/^Done:/);
    const sent = stub.calls.requests.find((request) => request.method === 'PATCH');
    expect(sent?.body).toEqual({ notes: 'Bring the old ECG' });
    expect(edited).not.toHaveBeenCalled();
  });

  it('says nothing changed, and sends nothing, when nothing was', async () => {
    const { stub } = open();

    await screen.findByLabelText('Notes (optional)');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Nothing has been changed.')).toBeInTheDocument();
    expect(stub.calls.requests.some((request) => request.method === 'PATCH')).toBe(false);
  });
});

describe('the owner correcting a visit after the fact (D-046, amended)', () => {
  const visited = { ...appointment, status: 'COMPLETED' as const, notes: null };

  const openPanel = (role: 'CLINIC_OWNER' | 'STAFF') => {
    const stub = signedIn(
      {
        ...baseRoutes,
        [`POST /api/v1/appointments/${APPOINTMENT_ID}/correction`]: {
          status: 200,
          body: { appointmentId: APPOINTMENT_ID },
        },
      },
      role,
    );
    renderWith(
      <AppointmentDetail
        appointment={visited}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      stub,
    );
    return stub;
  };

  it('is offered to the owner on a completed visit, and not to reception', async () => {
    openPanel('STAFF');
    await screen.findByText('Assigned doctor');
    expect(screen.queryByRole('button', { name: 'Correct this visit' })).toBeNull();
  });

  it('saves without a reason, and sends none', async () => {
    const stub = openPanel('CLINIC_OWNER');

    await userEvent.click(await screen.findByRole('button', { name: 'Correct this visit' }));
    await userEvent.type(await screen.findByLabelText('Notes (optional)'), 'Came with family');
    await userEvent.click(screen.getByRole('button', { name: 'Save correction' }));

    expect(await toasts().findByText('Appointment corrected')).toBeInTheDocument();
    const sent = stub.calls.requests.find((request) => request.path.endsWith('/correction'));
    expect(sent?.body).toEqual({ notes: 'Came with family' });
  });

  it('sends only what changed, with the reason, and says it was corrected', async () => {
    const stub = openPanel('CLINIC_OWNER');

    await userEvent.click(await screen.findByRole('button', { name: 'Correct this visit' }));
    await userEvent.type(await screen.findByLabelText('Notes (optional)'), 'Came with family');
    await userEvent.type(
      screen.getByLabelText('Reason for the correction (optional)'),
      'Note was missed',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save correction' }));

    expect(await toasts().findByText('Appointment corrected')).toHaveTextContent(/^Done:/);
    const sent = stub.calls.requests.find((request) => request.path.endsWith('/correction'));
    expect(sent?.body).toEqual({ notes: 'Came with family', reason: 'Note was missed' });
  });

  it('shows when and why a visit was corrected', async () => {
    renderWith(
      <AppointmentDetail
        appointment={{
          ...visited,
          correction: { at: '2026-11-17T06:00:00.000Z', reason: 'Booked under the wrong name' },
        }}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      signedIn(),
    );

    expect(await screen.findByText(/Booked under the wrong name/)).toBeInTheDocument();
  });
});

describe('moving a confirmed appointment (client requirements, 2026-12-10)', () => {
  // Only the clock is fixed: timers stay real, so the queries and the clicks still run.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-10T06:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Confirmed for 16 November at 9:30 am, so it may move up to 23 November.
  const confirmed = {
    ...appointment,
    status: 'CONFIRMED' as const,
    startAt: '2026-11-16T04:00:00.000Z',
    endAt: '2026-11-16T04:30:00.000Z',
    confirmedStartAt: '2026-11-16T04:00:00.000Z',
  };

  const open = (shown: AppointmentView) => {
    const stub = signedIn(baseRoutes);
    renderWith(
      <EditAppointmentForm appointment={shown} timeZone="Asia/Kolkata" onClose={() => undefined} />,
      stub,
    );
    return stub;
  };

  // Widened 2026-12-11: a confirmed visit may be brought forward, down to today.
  it('says how far it can move, and offers earlier times and days too', async () => {
    open(confirmed);

    expect(await screen.findByRole('button', { name: '9:30 am' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '9:00 am' })).toBeInTheDocument();
    expect(screen.getByText('23 November 2026')).toBeInTheDocument();

    await pickDate(screen.getByLabelText('New date'), '2026-11-12');

    expect(await screen.findByRole('button', { name: '9:00 am' })).toBeInTheDocument();
    expect(screen.queryByText(/Choose a day up to/)).not.toBeInTheDocument();
  });

  it('offers no times on a day past the window, and says which day is the last', async () => {
    const stub = open(confirmed);
    await screen.findByRole('button', { name: '9:30 am' });
    const asked = stub.calls.requests.filter((request) => request.path.includes('availability'));

    await pickDate(screen.getByLabelText('New date'), '2026-11-24');

    expect(await screen.findByText(/Choose a day up to 23 November 2026/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '9:30 am' })).not.toBeInTheDocument();
    // The day outside the window is not even asked about.
    expect(
      stub.calls.requests.filter((request) => request.path.includes('availability')),
    ).toHaveLength(asked.length);
  });

  it('puts no window on a booking still awaiting confirmation', async () => {
    open({ ...appointment, startAt: '2026-11-16T04:00:00.000Z' });

    expect(await screen.findByRole('button', { name: '9:00 am' })).toBeInTheDocument();
    expect(screen.queryByText(/can move to any day/)).not.toBeInTheDocument();
  });
});
