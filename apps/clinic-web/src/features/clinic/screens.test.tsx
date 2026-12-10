import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseOption, renderWith, stubClient, toasts, user } from '../../test-support/harness';
import {
  agenda,
  appointment,
  baseRoutes,
  clinic,
  DOCTOR_ID,
  ORGANISATION_ID,
  SERVICE_ID,
} from '../../test-support/fixtures';
import { ServicesPage } from '../services/ServicesPage';
import { StaffPage } from '../staff/StaffPage';
import { SettingsPage } from '../settings/SettingsPage';
import { OverviewPage } from '../overview/OverviewPage';
import { RemindersPage } from '../placeholders/pages';

/**
 * The screens that read and write the clinic's own configuration, plus the three that have no
 * endpoint at all.
 *
 * The last group is the one worth having tests for. An honest empty state is a decision, and a
 * decision with no test is a decision somebody replaces with a chart.
 */

const signedIn = (
  routes = baseRoutes,
  role: 'CLINIC_OWNER' | 'CLINIC_MANAGER' | 'STAFF' = 'CLINIC_OWNER',
) => stubClient({ user: user(role), bootSucceeds: true, routes });

describe('services', () => {
  it('lists a service with its duration and price in rupees', async () => {
    renderWith(<ServicesPage />, signedIn());

    const card = (await screen.findByRole('heading', { name: 'Consultation' })).closest('li');

    expect(card).not.toBeNull();
    expect(within(card!).getByText('30 min')).toBeInTheDocument();
    // 50000 paise is ₹500, divided at this edge and nowhere deeper.
    expect(within(card!).getByText('₹500')).toBeInTheDocument();
  });

  it('shows an inactive service as inactive rather than hiding it', async () => {
    renderWith(<ServicesPage />, signedIn());

    // Hiding it would leave a clinic unable to bring a service back.
    expect(await screen.findByText('Retired Service')).toBeInTheDocument();
    expect(screen.getByText('Inactive')).toBeInTheDocument();
  });

  it('converts rupees to paise when saving', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`POST /api/v1/organisations/${ORGANISATION_ID}/services`]: {
        status: 201,
        body: { serviceId: SERVICE_ID },
      },
    });

    renderWith(<ServicesPage />, stub);
    await userEvent.click(await screen.findByRole('button', { name: /Add service/ }));

    await userEvent.type(screen.getByLabelText('Service name'), 'Dressing');
    await userEvent.clear(screen.getByLabelText('Price in rupees'));
    await userEvent.type(screen.getByLabelText('Price in rupees'), '250');
    await userEvent.click(screen.getByRole('button', { name: 'Save service' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'POST');
      expect(sent?.body).toMatchObject({ name: 'Dressing', priceMinor: 25000 });
    });
    expect(await toasts().findByText('Service added')).toBeInTheDocument();
  });

  it('shows the server’s refusal of a new service in an error toast (2026-12-03)', async () => {
    renderWith(
      <ServicesPage />,
      signedIn({
        ...baseRoutes,
        [`POST /api/v1/organisations/${ORGANISATION_ID}/services`]: {
          status: 409,
          body: {
            type: 'about:blank',
            title: 'Conflict',
            status: 409,
            detail: 'A service with that name already exists.',
          },
        },
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: /Add service/ }));
    await userEvent.type(screen.getByLabelText('Service name'), 'Dressing');
    await userEvent.click(screen.getByRole('button', { name: 'Save service' }));

    expect(await toasts().findByText('A service with that name already exists.')).toHaveTextContent(
      /^Error:/,
    );
    expect(screen.getByLabelText('Service name')).toHaveValue('Dressing');
  });

  it('sends an empty price as null, which is not the same as free', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`POST /api/v1/organisations/${ORGANISATION_ID}/services`]: {
        status: 201,
        body: { serviceId: SERVICE_ID },
      },
    });

    renderWith(<ServicesPage />, stub);
    await userEvent.click(await screen.findByRole('button', { name: /Add service/ }));

    await userEvent.type(screen.getByLabelText('Service name'), 'Dressing');
    await userEvent.clear(screen.getByLabelText('Price in rupees'));
    await userEvent.click(screen.getByRole('button', { name: 'Save service' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'POST');
      expect(sent?.body).toMatchObject({ priceMinor: null });
    });
  });

  it('adds a charge priced at the visit and never booked, such as medicines (D-031)', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`POST /api/v1/organisations/${ORGANISATION_ID}/services`]: {
        status: 201,
        body: { serviceId: SERVICE_ID },
      },
    });

    renderWith(<ServicesPage />, stub);
    await userEvent.click(await screen.findByRole('button', { name: /Add service/ }));

    // Toggles, not checkboxes, and no Active one: a new service is active, and the card's
    // Deactivate button is the one place that changes (2026-12-04).
    const dialog = within(screen.getByRole('dialog', { name: 'Add service' }));
    expect(dialog.getByRole('switch', { name: 'Bookable' })).toBeChecked();
    expect(dialog.getByRole('switch', { name: 'Price decided at the visit' })).not.toBeChecked();
    expect(dialog.queryByRole('switch', { name: /Active/ })).not.toBeInTheDocument();
    expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Service name'), 'Medicines');
    await userEvent.type(screen.getByLabelText('Price in rupees'), '250');
    await userEvent.click(screen.getByLabelText(/Price decided at the visit/));
    // No fixed price to enter once it is decided at the visit. Disabled rather than removed,
    // so the modal keeps its height.
    expect(screen.getByLabelText('Price in rupees')).toBeDisabled();
    await userEvent.click(screen.getByLabelText(/^Bookable/));
    // A length means nothing for what is never booked, so it is not asked for.
    expect(screen.getByLabelText('Duration in minutes')).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Save service' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'POST');
      expect(sent?.body).toMatchObject({
        name: 'Medicines',
        priceMinor: null,
        priceAtVisit: true,
        bookable: false,
        active: true,
        // The hidden field's default is kept, so the save is not blocked by a field not shown.
        durationMinutes: 30,
      });
      // Not bookable, so no doctor offers it and the doctors are not sent at all.
      expect(sent?.body).not.toHaveProperty('doctorIds');
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('adds a follow-up consultation with its gap and an advance (client requirements, 2026-12-10)', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`POST /api/v1/organisations/${ORGANISATION_ID}/services`]: {
        status: 201,
        body: { serviceId: SERVICE_ID },
      },
    });

    renderWith(<ServicesPage />, stub);
    await userEvent.click(await screen.findByRole('button', { name: /Add service/ }));

    await userEvent.type(screen.getByLabelText('Service name'), 'Follow-up within 1.5 years');
    await userEvent.type(screen.getByLabelText('Price in rupees'), '3700');
    // A gap belongs to a follow-up only, so it waits for the rule.
    expect(screen.getByLabelText('Follow-up gap in months')).toBeDisabled();
    await chooseOption(screen.getByRole('combobox', { name: 'Consultation type' }), 'Follow-up');
    await userEvent.type(screen.getByLabelText('Follow-up gap in months'), '18');
    await userEvent.type(screen.getByLabelText('Advance in rupees'), '600');
    await userEvent.click(screen.getByRole('button', { name: 'Save service' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'POST');
      expect(sent?.body).toMatchObject({
        name: 'Follow-up within 1.5 years',
        priceMinor: 370_000,
        visitRule: 'FOLLOW_UP',
        followUpWithinMonths: 18,
        advanceMinor: 60_000,
      });
    });
  });

  it('sends no rule, gap or advance for an ordinary service', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`POST /api/v1/organisations/${ORGANISATION_ID}/services`]: {
        status: 201,
        body: { serviceId: SERVICE_ID },
      },
    });

    renderWith(<ServicesPage />, stub);
    await userEvent.click(await screen.findByRole('button', { name: /Add service/ }));
    await userEvent.type(screen.getByLabelText('Service name'), 'ECG');
    await userEvent.type(screen.getByLabelText('Price in rupees'), '600');
    await userEvent.click(screen.getByRole('button', { name: 'Save service' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'POST');
      expect(sent?.body).toMatchObject({
        name: 'ECG',
        visitRule: null,
        followUpWithinMonths: null,
        advanceMinor: null,
        // A new service is mentioned to callers and booked by the agent, as before D-038.
        offeredToCallers: true,
        bookedByCallback: false,
      });
    });
  });

  it('adds a service the agent confirms only when named, booked by callback (D-038)', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`POST /api/v1/organisations/${ORGANISATION_ID}/services`]: {
        status: 201,
        body: { serviceId: SERVICE_ID },
      },
    });

    renderWith(<ServicesPage />, stub);
    await userEvent.click(await screen.findByRole('button', { name: /Add service/ }));
    await userEvent.type(screen.getByLabelText('Service name'), 'Panchakarma');
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('switch', { name: 'Mention to callers' })).toBeChecked();
    expect(dialog.getByRole('switch', { name: 'Booked by callback' })).not.toBeChecked();
    await userEvent.click(dialog.getByRole('switch', { name: 'Mention to callers' }));
    await userEvent.click(dialog.getByRole('switch', { name: 'Booked by callback' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save service' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'POST');
      expect(sent?.body).toMatchObject({
        name: 'Panchakarma',
        offeredToCallers: false,
        bookedByCallback: true,
      });
    });
  });

  it('says on the card how the agent treats a hidden, callback service', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
        body: {
          ...clinic,
          services: [
            {
              ...clinic.services[0],
              name: 'Panchakarma',
              offeredToCallers: false,
              bookedByCallback: true,
            },
          ],
        },
      },
    });

    renderWith(<ServicesPage />, stub);

    expect(
      await screen.findByText(
        'Confirmed to callers only when they name it. The reception calls the caller back to book.',
      ),
    ).toBeInTheDocument();
  });

  it('shows a consultation rule and its advance on the service card', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
        body: {
          ...clinic,
          services: [
            {
              ...clinic.services[0],
              name: 'First visit',
              visitRule: 'FIRST_VISIT',
              advanceMinor: 60_000,
            },
          ],
        },
      },
    });

    renderWith(<ServicesPage />, stub);

    expect(await screen.findByText('First visit. Advance ₹600.')).toBeInTheDocument();
  });

  const editConsultation = async () => {
    const [consultation] = await screen.findAllByRole('button', { name: 'Edit service' });
    if (consultation === undefined) {
      throw new Error('no Edit service button');
    }
    await userEvent.click(consultation);
  };
  const servicePatch = {
    [`PATCH /api/v1/organisations/${ORGANISATION_ID}/services/${SERVICE_ID}`]: { status: 204 },
  };

  it('chooses the doctors who offer a service from its own form (2026-12-04)', async () => {
    const secondId = `${DOCTOR_ID.slice(0, -1)}9`;
    const stub = signedIn({
      ...baseRoutes,
      ...servicePatch,
      [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
        body: {
          ...clinic,
          doctors: [
            ...clinic.doctors,
            { ...clinic.doctors[0], id: secondId, fullName: 'Dr Second Doctor' },
          ],
        },
      },
    });

    renderWith(<ServicesPage />, stub);
    await editConsultation();

    // Neither doctor has a list, so both offer every service: everyone starts selected.
    const doctors = screen.getByRole('combobox', { name: 'Doctors' });
    expect(doctors).toHaveTextContent('All doctors');
    await userEvent.click(doctors);
    const doctor = () => screen.getByRole('option', { name: 'Dr Test Doctor' });
    const all = () => screen.getByRole('option', { name: 'All doctors' });
    expect(doctor()).toHaveAttribute('aria-selected', 'true');
    expect(all()).toHaveAttribute('aria-selected', 'true');

    // "All doctors" with everyone on clears them; the list stays open for the next choice.
    await userEvent.click(all());
    expect(doctor()).toHaveAttribute('aria-selected', 'false');
    expect(all()).toHaveAttribute('aria-selected', 'false');
    await userEvent.click(doctor());
    expect(all()).toHaveAttribute('aria-selected', 'false');
    await userEvent.keyboard('{Escape}');
    expect(doctors).toHaveTextContent('Dr Test Doctor');

    await userEvent.click(screen.getByRole('button', { name: 'Save service' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'PATCH');
      expect(sent?.body).toMatchObject({ doctorIds: [DOCTOR_ID] });
    });
  });

  it('gives every service to the only doctor, with no dropdown (2026-12-04)', async () => {
    const stub = signedIn({
      ...baseRoutes,
      ...servicePatch,
      [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
        // A fixed list without the Consultation, so saving has to add it.
        body: { ...clinic, doctors: [{ ...clinic.doctors[0], serviceIds: [`${SERVICE_ID}x`] }] },
      },
    });

    renderWith(<ServicesPage />, stub);
    await editConsultation();

    expect(screen.queryByRole('combobox', { name: 'Doctors' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save service' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'PATCH');
      expect(sent?.body).toMatchObject({ doctorIds: [DOCTOR_ID] });
    });
  });

  it('leaves an inactive doctor out of a service’s doctors (2026-12-04)', async () => {
    const stub = signedIn({
      ...baseRoutes,
      ...servicePatch,
      [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
        body: {
          ...clinic,
          doctors: [
            { ...clinic.doctors[0], serviceIds: [`${SERVICE_ID}x`] },
            {
              ...clinic.doctors[0],
              id: `${DOCTOR_ID.slice(0, -1)}9`,
              fullName: 'Dr Away Doctor',
              active: false,
            },
          ],
        },
      },
    });

    renderWith(<ServicesPage />, stub);
    await editConsultation();

    // One active doctor left, so it is the only-doctor case: no dropdown, and only them sent.
    expect(screen.queryByRole('combobox', { name: 'Doctors' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save service' }));

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'PATCH');
      expect(sent?.body).toMatchObject({ doctorIds: [DOCTOR_ID] });
    });
  });

  it('says on each card whether a service is booked or charged at the visit', async () => {
    renderWith(<ServicesPage />, signedIn());

    expect(await screen.findByText('Charged at the visit, never booked.')).toBeInTheDocument();
    expect(screen.getByText('At the visit')).toBeInTheDocument();
  });

  it('deactivates rather than deletes', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`PATCH /api/v1/organisations/${ORGANISATION_ID}/services/${SERVICE_ID}`]: { status: 204 },
    });

    renderWith(<ServicesPage />, stub);
    // The Consultation's card: the fixture also has Medicine, in use but never booked (D-031).
    const [consultation] = await screen.findAllByRole('button', { name: 'Deactivate' });
    if (consultation === undefined) {
      throw new Error('no Deactivate button');
    }
    await userEvent.click(consultation);

    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'PATCH');
      // A service with appointments against it cannot be removed without taking the history
      // with it, so the API has no delete and this sends `active: false`.
      expect(sent?.body).toEqual({ active: false });
    });
  });

  it('says what to do when a clinic has no services', async () => {
    renderWith(
      <ServicesPage />,
      signedIn({
        ...baseRoutes,
        [`GET /api/v1/organisations/${ORGANISATION_ID}`]: { body: { ...clinic, services: [] } },
      }),
    );

    expect(await screen.findByText('No services yet')).toBeInTheDocument();
    // Nothing can be booked without one, which the body says rather than implying.
    expect(screen.getByText(/nothing can be booked until one exists/)).toBeInTheDocument();
  });
});

describe('doctors and staff', () => {
  it('shows the doctor and points to doctor availability', async () => {
    renderWith(<StaffPage />, signedIn());

    expect(await screen.findByText('Dr Test Doctor')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open doctor availability' })).toHaveAttribute(
      'href',
      '/settings?section=doctors',
    );
  });

  it('points at the one opening-hours editor, in Clinic Settings', async () => {
    renderWith(<StaffPage />, signedIn());

    // Two editors for one record is two things to keep in step; this screen no longer has one.
    expect(await screen.findByRole('link', { name: 'Open opening hours' })).toHaveAttribute(
      'href',
      '/settings?section=hours',
    );
    expect(screen.queryByLabelText('Starts')).not.toBeInTheDocument();
  });

  it('says the staff list is unavailable rather than showing an empty one', async () => {
    renderWith(<StaffPage />, signedIn());

    expect(await screen.findByText('The staff list is not available yet')).toBeInTheDocument();
  });
});

describe('clinic settings', () => {
  it('saves the clinic name and mobile number together from Clinic profile', async () => {
    const path = `/api/v1/organisations/${ORGANISATION_ID}/profile`;
    const stub = signedIn({ ...baseRoutes, [`PUT ${path}`]: { status: 204 } });
    renderWith(<SettingsPage />, stub);

    const name = await screen.findByLabelText('Clinic name');
    const mobile = screen.getByLabelText('Mobile number');
    expect(name).toHaveValue('Test Clinic One');
    expect(mobile).toHaveValue(clinic.organisation.clinicPhone);

    await userEvent.clear(name);
    await userEvent.type(name, 'Renamed Clinic');
    await userEvent.clear(mobile);
    await userEvent.type(mobile, '098765 43211');
    await userEvent.click(screen.getByRole('button', { name: 'Save clinic profile' }));

    expect(await toasts().findByText('Clinic profile saved')).toBeInTheDocument();
    expect(stub.calls.requests.find((request) => request.method === 'PUT')).toMatchObject({
      path,
      body: { name: 'Renamed Clinic', contactPhone: '098765 43211' },
    });
  });

  it('keeps clinic identity read-only for a clinic manager', async () => {
    const stub = stubClient({
      user: user('CLINIC_MANAGER'),
      bootSucceeds: true,
      routes: baseRoutes,
    });
    renderWith(<SettingsPage />, stub);

    expect(await screen.findByLabelText('Clinic name')).toBeDisabled();
    expect(screen.getByLabelText('Mobile number')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save clinic profile' })).not.toBeInTheDocument();
  });

  it('saves one section at a time, naming what was saved', async () => {
    const stub = signedIn({
      ...baseRoutes,
      [`PUT /api/v1/organisations/${ORGANISATION_ID}/booking-policy`]: { status: 204 },
    });

    renderWith(<SettingsPage />, stub);

    await userEvent.click(await screen.findByRole('tab', { name: /Booking preferences/ }));
    await userEvent.clear(await screen.findByLabelText('Minimum notice, in minutes'));
    await userEvent.type(screen.getByLabelText('Minimum notice, in minutes'), '120');
    await userEvent.click(screen.getByRole('button', { name: 'Save booking preferences' }));

    expect(await toasts().findByText('Booking preferences saved')).toHaveTextContent(/^Done:/);

    const sent = stub.calls.requests.filter((request) => request.method === 'PUT');
    // ONE request, for the section whose button was pressed. A single page-wide save would
    // have sent four and then had to explain a partial failure.
    expect(sent).toHaveLength(1);
    expect(sent[0]?.path).toContain('/booking-policy');
    expect(sent[0]?.body).toMatchObject({ minimumNoticeMinutes: 120 });
    // No longer asked (2026-12-01), so cleared: nothing unseen spaces out the day or is read out.
    expect(sent[0]?.body).toMatchObject({ defaultBufferMinutes: null, noShowPolicy: null });
    expect(screen.queryByLabelText(/Gap after each appointment/)).toBeNull();
    expect(screen.queryByLabelText('No-show policy')).toBeNull();
  });

  const openHours = async (stub = signedIn()) => {
    renderWith(<SettingsPage />, stub);
    await userEvent.click(await screen.findByRole('tab', { name: /Opening hours/ }));
    return stub;
  };

  const savedWeek = async (stub: ReturnType<typeof signedIn>) => {
    let days: readonly { weekday: string; segments: unknown[] }[] = [];
    await waitFor(() => {
      const sent = stub.calls.requests.find((request) => request.method === 'PUT');
      days = (sent?.body as { days: typeof days }).days;
      expect(days).toHaveLength(7);
    });
    return days;
  };

  const withHoursSave = () =>
    signedIn({
      ...baseRoutes,
      [`PUT /api/v1/organisations/${ORGANISATION_ID}/hours`]: { status: 204 },
    });

  it('edits the opening hours here, seeded from the clinic, a day at a time', async () => {
    await openHours();

    // Monday is selected first, and the fixture opens it 09:00 to 17:00.
    expect(await screen.findByRole('heading', { name: 'Monday availability' })).toBeInTheDocument();
    expect(screen.getByLabelText('From')).toHaveValue('09:00');
    expect(screen.getByLabelText('To')).toHaveValue('17:00');
    expect(screen.getByRole('switch', { name: 'Saturday open' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    // Nothing changed yet, so there is nothing to save or discard.
    expect(screen.getByRole('button', { name: 'Save weekly schedule' })).toBeDisabled();
  });

  it('opens a closed day and saves all seven weekdays', async () => {
    const stub = await openHours(withHoursSave());

    await userEvent.click(await screen.findByRole('switch', { name: 'Saturday open' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save weekly schedule' }));

    const days = await savedWeek(stub);
    /**
     * ALL SEVEN, including the closed ones: the API's contract, since a weekly off is a
     * weekday with no segments and an omission is not a closure.
     */
    expect(days.find((day) => day.weekday === 'SATURDAY')?.segments).toEqual([
      { opensAtMinute: 540, closesAtMinute: 1020 },
    ]);
    expect(days.find((day) => day.weekday === 'SUNDAY')?.segments).toEqual([]);
    expect(await toasts().findByText('Opening hours saved')).toBeInTheDocument();
  });

  it('takes as many sittings in a day as the clinic keeps, up to four (2026-12-01)', async () => {
    const stub = await openHours(withHoursSave());

    // Monday: 9 am to 1 pm, then 2 pm to 5 pm, then 6 pm to 8 pm.
    const firstEnd = await screen.findByLabelText('To');
    await userEvent.clear(firstEnd);
    await userEvent.type(firstEnd, '13:00');
    await userEvent.click(screen.getByRole('button', { name: 'Add hours' }));
    await userEvent.clear(screen.getByLabelText('From (2)'));
    await userEvent.type(screen.getByLabelText('From (2)'), '14:00');
    await userEvent.clear(screen.getByLabelText('To (2)'));
    await userEvent.type(screen.getByLabelText('To (2)'), '17:00');
    await userEvent.click(screen.getByRole('button', { name: 'Add hours' }));
    await userEvent.clear(screen.getByLabelText('From (3)'));
    await userEvent.type(screen.getByLabelText('From (3)'), '18:00');
    await userEvent.clear(screen.getByLabelText('To (3)'));
    await userEvent.type(screen.getByLabelText('To (3)'), '20:00');
    // The day list says it on the 12-hour clock.
    expect(screen.getByText('9 am to 1 pm, 2 pm to 5 pm, 6 pm to 8 pm')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save weekly schedule' }));

    const days = await savedWeek(stub);
    // D-013: each sitting is a segment, and the gaps between them are the breaks.
    expect(days.find((day) => day.weekday === 'MONDAY')?.segments).toEqual([
      { opensAtMinute: 540, closesAtMinute: 780 },
      { opensAtMinute: 840, closesAtMinute: 1020 },
      { opensAtMinute: 1080, closesAtMinute: 1200 },
    ]);
    // Each day is its own: Tuesday keeps its one range.
    expect(days.find((day) => day.weekday === 'TUESDAY')?.segments).toEqual([
      { opensAtMinute: 540, closesAtMinute: 1020 },
    ]);
  });

  it('refuses two sittings that overlap, and removes one on request', async () => {
    const stub = await openHours(withHoursSave());

    await userEvent.click(await screen.findByRole('button', { name: 'Add hours' }));
    await userEvent.clear(screen.getByLabelText('From (2)'));
    await userEvent.type(screen.getByLabelText('From (2)'), '16:00');
    await userEvent.click(screen.getByRole('button', { name: 'Save weekly schedule' }));

    expect(await screen.findByText(/Monday: two ranges overlap or meet/)).toBeInTheDocument();
    expect(stub.calls.requests.some((request) => request.method === 'PUT')).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: 'Remove hours 2 on Monday' }));
    expect(screen.queryByLabelText('From (2)')).toBeNull();
  });

  it('refuses hours the API would refuse, before sending anything', async () => {
    const stub = await openHours(withHoursSave());

    const ends = await screen.findByLabelText('To');
    await userEvent.clear(ends);
    await userEvent.type(ends, '08:00');
    await userEvent.click(screen.getByRole('button', { name: 'Save weekly schedule' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(stub.calls.requests.some((request) => request.method === 'PUT')).toBe(false);
  });

  it('shows the hours to a role that may not change them, with nothing to press', async () => {
    await openHours(signedIn(baseRoutes, 'STAFF'));

    expect(await screen.findByLabelText('From')).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Monday open' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Add hours' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save weekly schedule' })).not.toBeInTheDocument();
  });

  describe('doctor availability', () => {
    const doctorWeek = {
      days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].map(
        (weekday) => ({
          weekday,
          segments:
            weekday === 'MONDAY'
              ? [
                  { opensAtMinute: 600, closesAtMinute: 750 },
                  { opensAtMinute: 810, closesAtMinute: 960 },
                ]
              : [],
        }),
      ),
    };
    const hoursPath = `/api/v1/organisations/${ORGANISATION_ID}/doctors/${DOCTOR_ID}/hours`;
    const routes = {
      ...baseRoutes,
      [`GET ${hoursPath}`]: { body: doctorWeek },
      [`PUT ${hoursPath}`]: { status: 204 },
    };

    it('adds a doctor from the clinic and opens the new doctor’s settings', async () => {
      const clinicPath = `GET /api/v1/organisations/${ORGANISATION_ID}`;
      const doctorsPath = `/api/v1/organisations/${ORGANISATION_ID}/doctors`;
      const newDoctor = {
        id: DOCTOR_ID,
        fullName: 'Dr New Doctor',
        specialty: 'General medicine',
        bufferMinutes: 0,
        active: true,
      };
      const mockRoutes: Record<string, (typeof baseRoutes)[string]> = {
        ...routes,
        [clinicPath]: { body: { ...clinic, doctors: [] } },
        [`POST ${doctorsPath}`]: { status: 201, body: { doctorId: newDoctor.id } },
      };
      const stub = signedIn(mockRoutes, 'CLINIC_MANAGER');
      renderWith(<SettingsPage />, stub, ['/settings?section=doctors']);

      await userEvent.click(await screen.findByRole('button', { name: 'Add doctor' }));
      const form = within(screen.getByRole('dialog', { name: 'Add doctor' }));
      await userEvent.type(form.getByLabelText('Doctor name'), newDoctor.fullName);
      await userEvent.type(form.getByLabelText('Specialty'), newDoctor.specialty);
      mockRoutes[clinicPath] = { body: { ...clinic, doctors: [newDoctor] } };
      await userEvent.click(form.getByRole('button', { name: 'Save doctor' }));

      // The clinic's first doctor: their week opens straight away, with no one-name list.
      expect(
        await screen.findByRole('heading', { name: 'Dr New Doctor · working hours' }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('list', { name: 'Doctors' })).not.toBeInTheDocument();
      expect(stub.calls.requests.find((request) => request.method === 'POST')).toMatchObject({
        path: doctorsPath,
        body: {
          fullName: newDoctor.fullName,
          specialty: newDoctor.specialty,
          active: true,
          bufferMinutes: 0,
        },
      });
    });

    it('chooses a new doctor’s services as it is added, with no gap field (2026-12-04)', async () => {
      const doctorsPath = `/api/v1/organisations/${ORGANISATION_ID}/doctors`;
      const ecg = `${SERVICE_ID.slice(0, -1)}9`;
      const stub = signedIn({
        ...routes,
        [`POST ${doctorsPath}`]: { status: 201, body: { doctorId: DOCTOR_ID } },
        [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
          body: {
            ...clinic,
            services: [...clinic.services, { ...clinic.services[0], id: ecg, name: 'ECG' }],
          },
        },
      });
      renderWith(<SettingsPage />, stub, ['/settings?section=doctors']);

      await userEvent.click(await screen.findByRole('button', { name: 'Add doctor' }));
      const form = within(screen.getByRole('dialog', { name: 'Add doctor' }));
      expect(form.queryByLabelText('Gap after each appointment (minutes)')).not.toBeInTheDocument();
      await userEvent.type(form.getByLabelText('Doctor name'), 'Dr Second Doctor');

      // Every bookable service to start with; Medicine is never booked, so it is not offered.
      const picker = form.getByRole('combobox', { name: 'Services' });
      expect(picker).toHaveTextContent('All services');
      await userEvent.click(picker);
      expect(screen.queryByRole('option', { name: 'Medicine' })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('option', { name: 'ECG' }));
      await userEvent.keyboard('{Escape}');
      await userEvent.click(form.getByRole('button', { name: 'Save doctor' }));

      await waitFor(() => {
        expect(stub.calls.requests.find((request) => request.method === 'POST')).toMatchObject({
          path: doctorsPath,
          body: { fullName: 'Dr Second Doctor', bufferMinutes: 0, serviceIds: [SERVICE_ID] },
        });
      });
    });

    it('removes a service and adds it back from the dropdown of what is not assigned (2026-12-04)', async () => {
      const doctorPath = `/api/v1/organisations/${ORGANISATION_ID}/doctors/${DOCTOR_ID}`;
      const ecg = `${SERVICE_ID.slice(0, -1)}9`;
      const stub = signedIn({
        ...routes,
        [`PATCH ${doctorPath}`]: { status: 204 },
        [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
          body: {
            ...clinic,
            services: [...clinic.services, { ...clinic.services[0], id: ecg, name: 'ECG' }],
          },
        },
      });
      renderWith(<SettingsPage />, stub, ['/settings?section=doctors']);

      // No list yet, so the doctor offers every bookable service; Medicine is never booked.
      const region = within(await screen.findByRole('region', { name: 'Bookable services' }));
      const assigned = () => region.getByRole('list', { name: 'Assigned services' });
      expect(
        within(assigned())
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual(['Consultation', 'ECG']);
      const add = region.getByRole('combobox', { name: 'Add a service' });
      expect(add).toBeDisabled();

      await userEvent.click(region.getByRole('button', { name: 'Remove ECG' }));
      expect(within(assigned()).queryByText('ECG')).not.toBeInTheDocument();
      // Now it can be added back: the dropdown lists only what the doctor does not have.
      expect(add).toBeEnabled();
      await userEvent.click(add);
      expect(screen.getByRole('option', { name: 'ECG' })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'Consultation' })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('option', { name: 'ECG' }));
      await userEvent.keyboard('{Escape}');
      expect(within(assigned()).getByText('ECG')).toBeInTheDocument();

      // Back to every service, which is what was saved, so there is nothing to save.
      expect(region.getByRole('button', { name: 'Save doctor services' })).toBeDisabled();
      await userEvent.click(region.getByRole('button', { name: 'Remove ECG' }));
      await userEvent.click(region.getByRole('button', { name: 'Save doctor services' }));

      expect(await toasts().findByText('Doctor services saved')).toBeInTheDocument();
      expect(stub.calls.requests.find((request) => request.method === 'PATCH')).toMatchObject({
        path: doctorPath,
        body: { serviceIds: [SERVICE_ID] },
      });
    });

    it("edits the chosen doctor's own week, not the clinic's", async () => {
      const stub = signedIn(routes);
      renderWith(<SettingsPage />, stub, ['/settings?section=doctors']);

      // The doctor's Monday, 10:00 to 16:00 with a break, not the clinic's 09:00 to 17:00.
      expect(await screen.findByLabelText('From')).toHaveValue('10:00');
      expect(screen.getByLabelText('To')).toHaveValue('12:30');
      expect(screen.getByLabelText('From (2)')).toHaveValue('13:30');
      // The only doctor: no list to pick from, and Add doctor sits beside Edit doctor.
      expect(
        screen.getByRole('heading', { name: 'Dr Test Doctor · working hours' }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('list', { name: 'Doctors' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add doctor' })).toBeInTheDocument();

      await userEvent.click(screen.getByRole('switch', { name: 'Tuesday open' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save weekly schedule' }));

      await waitFor(() => {
        const sent = stub.calls.requests.find((request) => request.method === 'PUT');
        expect(sent?.path).toBe(hoursPath);
        const days = (sent?.body as { days: readonly { weekday: string; segments: unknown[] }[] })
          .days;
        expect(days.find((day) => day.weekday === 'TUESDAY')?.segments).toEqual([
          { opensAtMinute: 540, closesAtMinute: 1020 },
        ]);
        expect(days.find((day) => day.weekday === 'MONDAY')?.segments).toHaveLength(2);
      });
      // Not the doctor's name: the toast says what was saved, not whose.
      expect(await toasts().findByText('Doctor hours saved')).toBeInTheDocument();
    });

    it('loads every doctor’s week up front, so switching doctors needs no request (2026-12-04)', async () => {
      const secondId = `${DOCTOR_ID.slice(0, -1)}9`;
      const secondPath = `/api/v1/organisations/${ORGANISATION_ID}/doctors/${secondId}/hours`;
      const stub = signedIn({
        ...routes,
        [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
          body: {
            ...clinic,
            doctors: [
              ...clinic.doctors,
              { ...clinic.doctors[0], id: secondId, fullName: 'Dr Second Doctor' },
            ],
          },
        },
        [`GET ${secondPath}`]: {
          body: {
            days: doctorWeek.days.map((day) => ({
              ...day,
              segments:
                day.weekday === 'MONDAY' ? [{ opensAtMinute: 480, closesAtMinute: 720 }] : [],
            })),
          },
        },
      });
      renderWith(<SettingsPage />, stub, ['/settings?section=doctors']);

      expect(await screen.findByLabelText('From')).toHaveValue('10:00');
      const hoursRequests = () =>
        stub.calls.requests.filter(
          (request) => request.method === 'GET' && request.path.endsWith('/hours'),
        );
      // Both weeks were asked for before anyone chose the second doctor.
      await waitFor(() => {
        expect(hoursRequests().map((request) => request.path)).toEqual(
          expect.arrayContaining([hoursPath, secondPath]),
        );
      });
      const before = hoursRequests().length;

      await userEvent.click(screen.getByRole('button', { name: /Dr Second Doctor/ }));

      // Straight from the cache: the week is there at once and nothing new was fetched.
      expect(screen.getByLabelText('From')).toHaveValue('08:00');
      expect(hoursRequests()).toHaveLength(before);
    });

    it('deactivates a doctor after saying how many upcoming visits stay booked (2026-12-04)', async () => {
      const doctorPath = `/api/v1/organisations/${ORGANISATION_ID}/doctors/${DOCTOR_ID}`;
      const stub = signedIn({
        ...routes,
        [`PATCH ${doctorPath}`]: { status: 204 },
        'GET /api/v1/appointments': {
          body: { items: [appointment, { ...appointment, id: 'second' }], nextCursor: null },
        },
      });
      renderWith(<SettingsPage />, stub, ['/settings?section=doctors']);

      expect(await screen.findByText('Active')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
      const dialog = within(screen.getByRole('dialog', { name: 'Deactivate Dr Test Doctor?' }));
      expect(
        await dialog.findByText(/Their 2 upcoming appointments stay booked/),
      ).toBeInTheDocument();
      // Counted for this doctor, from now, among the visits that still hold a slot.
      const counted = stub.calls.requests.find(
        (request) => request.method === 'GET' && request.path.startsWith('/api/v1/appointments'),
      );
      expect(counted?.path).toContain(`doctorId=${DOCTOR_ID}`);
      expect(counted?.path).toMatch(/status=SCHEDULED/);

      await userEvent.click(dialog.getByRole('button', { name: 'Deactivate' }));

      expect(await toasts().findByText('Doctor deactivated')).toBeInTheDocument();
      expect(stub.calls.requests.find((request) => request.method === 'PATCH')).toMatchObject({
        path: doctorPath,
        body: { active: false },
      });
    });

    it('shows an inactive doctor’s services without letting them change, and activates in one click', async () => {
      const doctorPath = `/api/v1/organisations/${ORGANISATION_ID}/doctors/${DOCTOR_ID}`;
      const stub = signedIn({
        ...routes,
        [`PATCH ${doctorPath}`]: { status: 204 },
        [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
          body: {
            ...clinic,
            doctors: clinic.doctors.map((doctor) => ({ ...doctor, active: false })),
          },
        },
      });
      renderWith(<SettingsPage />, stub, ['/settings?section=doctors']);

      const region = within(await screen.findByRole('region', { name: 'Bookable services' }));
      expect(screen.getByText('Inactive')).toBeInTheDocument();
      expect(region.getByText(/Activate the doctor to change these/)).toBeInTheDocument();
      expect(region.getByRole('list', { name: 'Assigned services' })).toBeInTheDocument();
      expect(region.queryByRole('combobox', { name: 'Add a service' })).not.toBeInTheDocument();
      expect(region.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument();
      expect(
        region.queryByRole('button', { name: 'Save doctor services' }),
      ).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Activate' }));

      expect(await toasts().findByText('Doctor activated')).toBeInTheDocument();
      expect(stub.calls.requests.find((request) => request.method === 'PATCH')).toMatchObject({
        path: doctorPath,
        body: { active: true },
      });
    });

    it('lets a role that may not change it read it', async () => {
      renderWith(<SettingsPage />, signedIn(routes, 'STAFF'), ['/settings?section=doctors']);

      expect(await screen.findByLabelText('From')).toBeDisabled();
      expect(screen.queryByRole('button', { name: 'Add doctor' })).not.toBeInTheDocument();
      expect(screen.getByRole('list', { name: 'Assigned services' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: 'Add a service' })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Save weekly schedule' }),
      ).not.toBeInTheDocument();
    });
  });

  it('shows the server’s refusal of a section in an error toast (2026-12-03)', async () => {
    renderWith(
      <SettingsPage />,
      signedIn({
        ...baseRoutes,
        [`PUT /api/v1/organisations/${ORGANISATION_ID}/booking-policy`]: {
          status: 422,
          body: {
            type: 'about:blank',
            title: 'Unprocessable',
            status: 422,
            detail: 'The booking policy could not be applied.',
          },
        },
      }),
    );

    await userEvent.click(await screen.findByRole('tab', { name: /Booking preferences/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Save booking preferences' }));

    expect(await toasts().findByText('The booking policy could not be applied.')).toHaveTextContent(
      /^Error:/,
    );
  });

  it('opens on the section the address names', async () => {
    renderWith(<SettingsPage />, signedIn(), ['/settings?section=booking']);

    expect(await screen.findByRole('heading', { name: 'Booking preferences' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Legal name')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Booking preferences/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName(/Booking preferences/);
  });

  it('moves between sections with the arrow keys, wrapping at the ends (2026-12-04)', async () => {
    renderWith(<SettingsPage />, signedIn());

    const profile = await screen.findByRole('tab', { name: /Clinic profile/ });
    // Roving focus: only the selected tab is in the Tab order, the rest are reached by arrows.
    expect(profile).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tab', { name: /Opening hours/ })).toHaveAttribute('tabindex', '-1');

    profile.focus();
    await userEvent.keyboard('{ArrowRight}');
    const hours = screen.getByRole('tab', { name: /Opening hours/ });
    expect(hours).toHaveFocus();
    expect(hours).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('heading', { name: 'Opening hours' })).toBeInTheDocument();

    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(screen.getByRole('tab', { name: /Booking preferences/ })).toHaveFocus();

    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: /Clinic profile/ })).toHaveFocus();
    expect(await screen.findByRole('heading', { name: 'Clinic profile' })).toBeInTheDocument();
  });

  it('warns when nobody has confirmed the opening hours', async () => {
    renderWith(
      <SettingsPage />,
      signedIn({
        ...baseRoutes,
        [`GET /api/v1/organisations/${ORGANISATION_ID}`]: {
          body: {
            ...clinic,
            organisation: { ...clinic.organisation, openingHoursCollectedAt: null },
          },
        },
      }),
    );

    await userEvent.click(await screen.findByRole('tab', { name: /Opening hours/ }));

    /**
     * D-013's distinction, on screen: hours that exist are not the same as hours somebody
     * confirmed, and until they are confirmed the agent states none and no slot is offered.
     */
    expect(await screen.findByText(/Nobody has confirmed/)).toBeInTheDocument();
  });

  it('has no AI receptionist section, and an old link to it opens the clinic profile (2026-12-03)', async () => {
    renderWith(<SettingsPage />, signedIn(), ['/settings?section=agent']);

    expect(await screen.findByRole('heading', { name: 'Clinic profile' })).toBeInTheDocument();
    const sections = screen.getByRole('tablist', { name: 'Settings sections' });
    expect(
      within(sections).queryByRole('tab', { name: /AI receptionist/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Greeting')).not.toBeInTheDocument();
  });
});

describe('the overview', () => {
  it('lists four of the day’s appointments, then links to the whole day (2026-11-27)', async () => {
    const day = agenda('day');
    const six = Array.from({ length: 6 }, (_, index) => ({
      ...appointment,
      id: `${appointment.id.slice(0, -1)}${String(index)}`,
    }));
    renderWith(
      <OverviewPage />,
      signedIn({
        ...baseRoutes,
        'GET /api/v1/appointments/agenda': { body: { ...day, appointments: six } },
      }),
    );

    const viewAll = await screen.findByRole('link', { name: /View all 6 appointments/ });
    expect(viewAll.getAttribute('href')).toMatch(
      /^\/appointments\?view=day&date=\d{4}-\d{2}-\d{2}$/,
    );
    expect(screen.getAllByRole('link', { name: /^Open Test Patient One/ })).toHaveLength(4);
  });

  it('shows today’s free slots by part of the day, each opening a filled-in booking in place', async () => {
    renderWith(<OverviewPage />, signedIn());

    expect(await screen.findByRole('heading', { name: 'Free slots today' })).toBeInTheDocument();
    // The fixture's two slots are 09:00 and 09:30 in Asia/Kolkata: both in the morning.
    const morning = await screen.findByRole('region', { name: 'Morning, 2 free' });
    await userEvent.click(within(morning).getAllByRole('button')[0] as HTMLElement);

    // The booking sheet opens over the overview (2026-11-30), on that doctor, service and time.
    const dialog = await screen.findByRole('dialog', { name: /Book/ });
    expect(await within(dialog).findByLabelText('Select service')).toHaveTextContent(
      'Consultation',
    );
    expect(await within(dialog).findByRole('button', { name: '9:00 am' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('heading', { name: 'Free slots today' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Available Slots' })).not.toBeInTheDocument();
  });

  /**
   * The cards against the overview fixture, whose figures are chosen so each card has
   * something different to say: a rise, a figure from nothing, and a fall.
   */
  it('shows the clinic’s own figures on the four cards', async () => {
    renderWith(<OverviewPage />, signedIn());

    // The cards draw before the figures arrive, with a dash where each number goes.
    await screen.findByText('+50%');
    const calls = screen.getByRole('heading', { name: 'Calls Answered' }).closest('section');
    const bookings = screen.getByRole('heading', { name: 'AI Bookings' }).closest('section');
    const attention = screen.getByRole('heading', { name: 'Needs Attention' }).closest('section');

    // 6 against 4 is +50%; 1 against 2 is −50%.
    expect(within(calls as HTMLElement).getByText('6')).toBeInTheDocument();
    expect(within(calls as HTMLElement).getByText('+50%')).toBeInTheDocument();
    expect(within(attention as HTMLElement).getByText('−50%')).toBeInTheDocument();

    /**
     * 3 against 0 has no percentage, and "New" is what it says rather than "+Infinity%" or
     * an invented figure. This is the one place a made-up number would be easiest to slip in.
     */
    expect(within(bookings as HTMLElement).getByText('New')).toBeInTheDocument();
  });

  it('defaults AI Revenue to today and changes the billed total for each period', async () => {
    renderWith(<OverviewPage />, signedIn());

    const revenue = within(await screen.findByRole('region', { name: 'Revenue Impact' }));
    expect(revenue.getByRole('button', { name: 'Today', pressed: true })).toBeInTheDocument();
    expect(await revenue.findByText('₹500')).toBeInTheDocument();

    for (const [period, amount] of [
      ['Week', '₹1,200'],
      ['Month', '₹3,000'],
      ['Total', '₹9,280.50'],
    ] as const) {
      await userEvent.click(revenue.getByRole('button', { name: period }));
      expect(revenue.getByRole('button', { name: period, pressed: true })).toBeInTheDocument();
      expect(revenue.getByText(amount)).toBeInTheDocument();
    }
  });

  const withAgent = (voiceAgent: { state: string; missing: string[] }) =>
    signedIn({
      ...baseRoutes,
      [`GET /api/v1/organisations/${ORGANISATION_ID}`]: { body: { ...clinic, voiceAgent } },
    });

  it('calls the agent live only when the server says so, and never claims call forwarding', async () => {
    renderWith(<OverviewPage />, withAgent({ state: 'LIVE', missing: [] }));

    expect(await screen.findByText('Live')).toBeInTheDocument();
    /**
     * The reference has a green "Call Forwarding active" chip. Forwarding is the Android app,
     * which does not exist yet, so asserting it is on would be the most confident claim on
     * the screen and the least true one.
     */
    expect(screen.queryByText(/Call Forwarding/)).not.toBeInTheDocument();
  });

  it('says what a partly configured agent still needs', async () => {
    renderWith(
      <OverviewPage />,
      withAgent({ state: 'PARTLY_CONFIGURED', missing: ['AGENT_NUMBER', 'WEBHOOK_SECRET'] }),
    );

    expect(await screen.findByText('Partly configured')).toBeInTheDocument();
    expect(
      screen.getByText(/still needs a phone number for the agent and the webhook secret/),
    ).toBeInTheDocument();
  });

  it('does not call an unconfigured agent live', async () => {
    renderWith(<OverviewPage />, signedIn());

    expect(await screen.findByText('Not configured')).toBeInTheDocument();
    expect(screen.queryByText('Live')).not.toBeInTheDocument();
  });

  it('keeps the other dashboard figures on today when changing the revenue period', async () => {
    const stub = signedIn();
    renderWith(<OverviewPage />, stub);

    await waitFor(() => {
      expect(
        stub.calls.requests.some((request) =>
          /analytics\/overview.*range=today/.test(request.path),
        ),
      ).toBe(true);
    });
    await userEvent.click(
      within(screen.getByRole('region', { name: 'Revenue Impact' })).getByRole('button', {
        name: 'Week',
      }),
    );
    expect(
      stub.calls.requests.some((request) =>
        /analytics\/overview.*range=(?!today)/.test(request.path),
      ),
    ).toBe(false);
    expect(screen.queryByLabelText('Period')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Book a visit/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Today’s schedule/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Last active/)).not.toBeInTheDocument();
    // Today's appointments in the calendar's own words, adding up to the total.
    const ring = await screen.findByRole('img', { name: /appointments today:/ });
    const [total, completed, pending, cancelled] = (
      ring.getAttribute('aria-label')?.match(/\d+/g) ?? []
    ).map(Number);
    expect(ring).toHaveAccessibleName(/completed, \d+ pending, \d+ cancelled$/);
    expect((completed ?? 0) + (pending ?? 0) + (cancelled ?? 0)).toBe(total);
    expect(screen.queryByText('Yet to come')).not.toBeInTheDocument();
  });

  it('keeps to today: no upcoming appointments card, the recent calls, and no charts', async () => {
    renderWith(<OverviewPage />, signedIn());

    expect(await screen.findByRole('heading', { name: 'Recent AI Calls' })).toBeInTheDocument();
    // Removed 2026-11-27: the next days are on the appointments page and the calendar.
    expect(
      screen.queryByRole('heading', { name: 'Upcoming Appointments' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'AI Call Activity' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Call Outcomes' })).not.toBeInTheDocument();
  });

  it('opens the list behind each card, and names the third card for what it counts', async () => {
    renderWith(<OverviewPage />, signedIn());

    const linkOf = async (name: string): Promise<string | null> =>
      (await screen.findByRole('heading', { name })).closest('a')?.getAttribute('href') ?? null;

    expect(await linkOf('Calls Answered')).toMatch(
      /^\/calls\?day=\d{4}-\d{2}-\d{2}&direction=INBOUND&status=COMPLETED$/,
    );
    expect(await linkOf('AI Bookings')).toMatch(
      /^\/appointments\?scope=ai&madeOn=\d{4}-\d{2}-\d{2}$/,
    );
    expect(await linkOf('Awaiting confirmation')).toBe('/appointments?scope=awaiting');
    expect(await linkOf('Needs Attention')).toMatch(
      /^\/calls\?day=\d{4}-\d{2}-\d{2}&status=MISSED$/,
    );
    expect(screen.queryByRole('heading', { name: 'Booking Requests' })).not.toBeInTheDocument();
  });

  it('lists the recent calls with their number, time, length and status, and opens one', async () => {
    renderWith(<OverviewPage />, signedIn());

    const table = await screen.findByRole('table', { name: 'The most recent calls' });
    const row = within(table)
      .getByRole('button', { name: 'Open the call with Test Patient One' })
      .closest('tr') as HTMLElement;
    expect(within(row).getByText('+919876543210')).toBeInTheDocument();
    expect(within(row).getByText('1m 32s')).toBeInTheDocument();
    expect(within(row).getByText('Incoming')).toBeInTheDocument();
    expect(within(row).getByText('Completed')).toBeInTheDocument();

    await userEvent.click(
      within(row).getByRole('button', { name: 'Open the call with Test Patient One' }),
    );
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('starts the calendar on Sunday, as the reference does', async () => {
    renderWith(<OverviewPage />, signedIn());

    const grid = await screen.findByRole('table', { name: /Appointments by day/ });
    const headings = within(grid)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent);

    expect(headings).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  });

  it('draws a month grid whose days carry the appointments on them', async () => {
    /**
     * THE CLOCK IS PINNED to the fixture's day, because the grid opens on the current month.
     * Unpinned, the test failed on 2026-12-01, the first day after the fixture's November.
     * Only `Date` is faked, so Testing Library's waits keep their real timers.
     */
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-16T06:00:00.000Z'));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    renderWith(<OverviewPage />, signedIn());

    const grid = await screen.findByRole('table', { name: /Appointments by day/ });

    // Six weeks of cells plus seven headings, which is what a month needs in the worst case.
    expect(within(grid).getAllByRole('cell')).toHaveLength(42);
    expect(within(grid).getByRole('columnheader', { name: 'Mon' })).toBeInTheDocument();

    /**
     * The count is in each cell's accessible NAME, not only in its dots. Three dots is the
     * visual cap, so a screen reader would otherwise be told less than the screen shows.
     *
     * Waited for, because the grid is drawn as soon as the clinic's time zone is known and the
     * month's appointments arrive after it. Asserting immediately would read the empty grid
     * that is correct for that instant.
     */
    await waitFor(() => {
      const withAppointments = within(grid)
        .getAllByRole('button')
        .filter((cell) => !/0 appointments/.test(cell.getAttribute('aria-label') ?? ''));

      expect(withAppointments.length).toBeGreaterThan(0);
    });
  });
  it('moves between months and asks the server for the one shown', async () => {
    const stub = signedIn();
    renderWith(<OverviewPage />, stub);

    await screen.findByRole('table', { name: /Appointments by day/ });
    const before = stub.calls.requests.filter((request) => request.path.includes('range=month'));

    await userEvent.click(screen.getByRole('button', { name: 'Next month' }));

    await waitFor(() => {
      const after = stub.calls.requests.filter((request) => request.path.includes('range=month'));
      expect(after.length).toBeGreaterThan(before.length);
    });
  });
  it('shows the day a receptionist clicks, by asking for that day', async () => {
    const stub = signedIn();
    renderWith(<OverviewPage />, stub);

    const grid = await screen.findByRole('table', { name: /Appointments by day/ });
    const cells = within(grid).getAllByRole('button');
    const target = cells[20];

    expect(target).toBeDefined();
    await userEvent.click(target!);

    // The day panel is its own query, because the month response is capped at the page size
    // and a busy clinic's day would otherwise look empty.
    await waitFor(() => {
      expect(stub.calls.requests.some((request) => request.path.includes('range=day'))).toBe(true);
    });
  });
});

describe('the screens with no endpoint', () => {
  /**
   * Call History is NO LONGER ONE OF THESE. It was an honest empty state while nothing wrote
   * a call row; it now reads the real endpoint, and its own suite covers it.
   */
  it.each([['Reminders', RemindersPage, /no tables and no endpoints/]])(
    '%s says what is missing rather than showing invented data',
    (_name, Page, expected) => {
      renderWith(<Page />, signedIn());

      expect(screen.getByText('Not built yet')).toBeInTheDocument();
      expect(screen.getByText(expected)).toBeInTheDocument();
    },
  );
});
