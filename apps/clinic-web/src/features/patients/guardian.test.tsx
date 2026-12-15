import { describe, expect, it } from 'vitest';
import type { PatientDetail } from '@clinicai/api-client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { renderWith, stubClient, user } from '../../test-support/harness';
import { baseRoutes, PATIENT_ID, patientDetail } from '../../test-support/fixtures';
import { PatientForm } from './PatientForm';
import { PatientProfilePage } from './PatientProfilePage';

/**
 * A minor's parent or guardian on the patient record (2026-12-15). The date of birth decides
 * whether the form asks, and the server refuses a minor saved without them.
 */

const signedIn = (routes = baseRoutes) =>
  stubClient({ user: user('CLINIC_OWNER'), bootSucceeds: true, routes });

const child: PatientDetail = { ...patientDetail, dateOfBirth: '2016-03-01', minor: true };

describe('the patient form', () => {
  it('asks for nobody’s guardian when the patient is an adult', async () => {
    renderWith(<PatientForm patient={patientDetail} onClose={() => undefined} />, signedIn());
    await screen.findByRole('dialog');

    expect(screen.queryByText('Parent or guardian')).not.toBeInTheDocument();
  });

  it('asks for the guardian of a patient under 18, and shows what the server refused', async () => {
    renderWith(
      <PatientForm patient={child} onClose={() => undefined} />,
      signedIn({
        ...baseRoutes,
        [`PATCH /api/v1/patients/${PATIENT_ID}`]: {
          status: 400,
          body: {
            type: 'about:blank',
            title: 'Validation failed',
            status: 400,
            detail:
              'This patient is under 18. Add their parent or guardian, and record that the guardian agreed.',
            errors: [
              { field: 'body.guardianName', message: 'is required for a patient under 18' },
              { field: 'body.guardianConsent', message: 'is required for a patient under 18' },
            ],
          },
        },
      }),
    );
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByText('Parent or guardian')).toBeInTheDocument();
    expect(within(dialog).getByText(/This patient is under 18/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save patient' }));

    expect(
      await within(dialog).findByText('Consent is required for a patient under 18'),
    ).toBeInTheDocument();
    expect(within(dialog).getAllByText('is required for a patient under 18')).toHaveLength(1);
  });
});

describe('the patient profile', () => {
  const profile = (patient: PatientDetail) =>
    renderWith(
      <Routes>
        <Route path="/patients/:patientId" element={<PatientProfilePage />} />
      </Routes>,
      signedIn({ ...baseRoutes, [`GET /api/v1/patients/${PATIENT_ID}`]: { body: patient } }),
      [`/patients/${PATIENT_ID}`],
    );

  it('says a minor’s guardian consent is missing', async () => {
    profile(child);

    expect(await screen.findByText('Not recorded: consent missing')).toBeInTheDocument();
  });

  it('names the guardian and who recorded their consent', async () => {
    profile({
      ...child,
      guardianName: 'Test Guardian Parent',
      guardianRelationship: 'Mother',
      guardianConsentAt: '2026-12-15T05:00:00.000Z',
      guardianConsentRecordedBy: 'Test Owner',
    });

    expect(
      await screen.findByText(/Test Guardian Parent \(Mother\), consent recorded .* by Test Owner/),
    ).toBeInTheDocument();
  });
});
