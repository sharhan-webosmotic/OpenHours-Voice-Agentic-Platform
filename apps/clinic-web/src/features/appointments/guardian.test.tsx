import { describe, expect, it } from 'vitest';
import type { AppointmentView, PatientDetail } from '@clinicai/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWith, stubClient, toasts, user } from '../../test-support/harness';
import {
  appointment,
  appointmentList,
  baseRoutes,
  patientDetail,
  PATIENT_ID,
} from '../../test-support/fixtures';
import { AppointmentDetail } from './AppointmentDetail';
import { AppointmentsPage } from './AppointmentsPage';

/**
 * A minor's booking and their guardian (2026-12-15).
 *
 * The agent books a caller who said the patient is under 18. Staff call the guardian back,
 * record them on the appointment, and only then can it be confirmed. The server holds the same
 * line, so these tests are about the screen saying so before a click is refused.
 */

const minorBooking: AppointmentView = {
  ...appointment,
  minorStated: true,
  guardian: { needed: true, name: null, relationship: null, consentAt: null },
};

const minorPatient: PatientDetail = { ...patientDetail, dateOfBirth: null, minor: null };

const signedIn = (routes = baseRoutes) =>
  stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true, routes });

const drawer = (routes = baseRoutes) =>
  renderWith(
    <AppointmentDetail
      appointment={minorBooking}
      timeZone="Asia/Kolkata"
      onClose={() => undefined}
      onReschedule={() => undefined}
    />,
    signedIn(routes),
  );

describe('a minor’s booking in the appointment drawer', () => {
  it('holds the confirmation and asks for the guardian', async () => {
    drawer({ ...baseRoutes, [`GET /api/v1/patients/${PATIENT_ID}`]: { body: minorPatient } });
    const dialog = await screen.findByRole('dialog');

    expect(
      within(dialog).getByRole('heading', { name: 'Minor: guardian details needed' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/The caller said the patient is under 18/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Confirm appointment' })).toBeDisabled();
  });

  it('refuses a consent from nobody before sending it', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`GET /api/v1/patients/${PATIENT_ID}`]: { body: minorPatient },
    });
    renderWith(
      <AppointmentDetail
        appointment={minorBooking}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      stub,
    );
    const dialog = await screen.findByRole('dialog');

    await userEvent.click(
      within(dialog).getByRole('switch', { name: /Guardian has given consent/ }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save guardian' }));

    expect(await within(dialog).findByText('Enter the guardian’s name')).toBeInTheDocument();
    expect(stub.calls.requests.some((request) => request.method === 'PATCH')).toBe(false);
  });

  it('records the guardian on the patient, and then the booking can be confirmed', async () => {
    let saved = false;
    const routes = {
      ...baseRoutes,
      [`PATCH /api/v1/patients/${PATIENT_ID}`]: { status: 204 },
      // Read when the drawer opens and again after the save invalidates it.
      get [`GET /api/v1/patients/${PATIENT_ID}`]() {
        return {
          body: saved
            ? {
                ...minorPatient,
                guardianName: 'Test Guardian Parent',
                guardianRelationship: 'Mother',
                guardianConsentAt: '2026-12-15T05:00:00.000Z',
                guardianConsentRecordedBy: 'Test Owner',
              }
            : minorPatient,
        };
      },
    };
    const stub = signedIn(routes);
    renderWith(
      <AppointmentDetail
        appointment={minorBooking}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      stub,
    );
    const dialog = await screen.findByRole('dialog');

    await userEvent.type(within(dialog).getByLabelText('Guardian’s name'), 'Test Guardian Parent');
    await userEvent.type(within(dialog).getByLabelText('Relationship to the patient'), 'Mother');
    await userEvent.click(
      within(dialog).getByRole('switch', { name: /Guardian has given consent/ }),
    );
    saved = true;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save guardian' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'PATCH');
      expect(sent?.body).toEqual({
        guardianName: 'Test Guardian Parent',
        guardianRelationship: 'Mother',
        guardianConsent: true,
      });
    });
    expect(await toasts().findByText('Guardian consent recorded')).toBeInTheDocument();
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: 'Confirm appointment' })).toBeEnabled();
    });
    expect(within(dialog).getByText('Test Guardian Parent (Mother)')).toBeInTheDocument();
  });

  it('shows nothing about a guardian on an adult’s booking', async () => {
    renderWith(
      <AppointmentDetail
        appointment={appointment}
        timeZone="Asia/Kolkata"
        onClose={() => undefined}
        onReschedule={() => undefined}
      />,
      signedIn(),
    );
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).queryByText(/guardian/i)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Confirm appointment' })).toBeEnabled();
  });
});

describe('a minor’s booking in the appointment list', () => {
  it('marks the row until the guardian has agreed', async () => {
    renderWith(
      <AppointmentsPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/appointments': {
          body: { ...appointmentList, items: [{ ...appointmentList.items[0]!, ...minorBooking }] },
        },
      }),
    );

    expect(await screen.findByText('Guardian needed')).toBeInTheDocument();
  });
});
