import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import {
  MAX_PER_SLOT_SUPPORTED,
  bookingPolicySchema,
  clinicHoursSchema,
  updateClinicProfileSchema,
  type BookingPolicyInput,
  type ClinicProfileInput,
} from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Field } from '../../components/ui/Field';
import { PageSkeleton } from '../../components/ui/Skeleton';
import { useCan } from '../../lib/useCan';
import { errorMessage } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import {
  useClinic,
  useReplaceHoursMutation,
  useUpdateBookingPolicyMutation,
  useUpdateProfileMutation,
} from '../clinic/api';
import { DoctorAvailability } from './DoctorAvailability';
import { SECTIONS, SettingsTabs, isSection, panelId, tabId, type SectionId } from './SettingsTabs';
import { WeeklyHoursEditor, type WeekHours } from './WeeklyHoursEditor';

/**
 * Clinic settings: a tab bar across the top and ONE section below it at a time, held
 * in the URL (`?section=hours`) so a link or a reload lands on the same panel. Each section is
 * a card with its heading, a sentence under it, its fields, and its own save.
 *
 * ─── FOUR DEVIATIONS, AND THE FIRST ONE IS THE IMPORTANT ONE ────────────────────
 *
 * 1. EACH SECTION SAVES ITSELF. The prototype has one "Save changes" bar for the whole page.
 *    The API replaces sections one at a time, so a single button would fire four requests and
 *    then have to explain a partial failure: profile saved, booking policy refused, two
 *    unknown. A per-section button says exactly what was saved.
 * 2. THE CLINIC NAME AND MOBILE NUMBER SAVE WITH THE PROFILE. The number is both the
 *    profile contact number and the public clinic line.
 * 3. OPENING HOURS ARE EDITED HERE, a day at a time, and nowhere else. The prototype has an
 *    editor on two screens; two editors for one record is two things to keep in step, so the
 *    one on Doctors and Staff now points here.
 * 4. THERE IS NO AI RECEPTIONIST SECTION. The capture has one, with a green toggle that admits
 *    it is simulated. The toggle never existed here: nothing in the platform turns an agent on
 *    or off, because a clinic's calls reach the agent through a number mapped to it in the
 *    admin console. The rest of the section (greeting, tone, escalations) was removed at the
 *    client's request on 2026-12-03, so what a caller hears is set by a platform administrator
 *    in the admin console, beside the number mapping, and nowhere else.
 */

const SectionCard = ({
  title,
  description,
  children,
  footer,
}: {
  readonly title: string;
  readonly description: string;
  readonly children: ReactNode;
  readonly footer?: ReactNode | undefined;
}) => {
  // The section's own icon, the one on its tab, so the two read as the same thing.
  const Icon = SECTIONS.find((section) => section.label === title)?.Icon;

  return (
    <Card padded={false} className="flex flex-col">
      <div className="flex items-start gap-4 border-border-chrome border-b px-6 py-4">
        {Icon !== undefined && (
          <span
            aria-hidden="true"
            className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-surface text-accent"
          >
            <Icon size={20} />
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="m-0 font-bold text-default text-lg tracking-[-0.3px]">{title}</h2>
          <p className="m-0 max-w-3xl text-muted text-sm">{description}</p>
        </div>
      </div>

      <div className="flex flex-col gap-6 px-6 py-5">{children}</div>

      {footer !== undefined && (
        <div className="flex items-center justify-end gap-3 border-border-chrome border-t px-6 py-4">
          {footer}
        </div>
      )}
    </Card>
  );
};

/** A titled group of fields inside a section, so a long form reads as parts. */
const FieldGroup = ({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) => (
  <fieldset className="m-0 flex flex-col gap-4 border-0 p-0">
    <legend className="mb-3 p-0 font-semibold text-muted text-xs uppercase tracking-[0.6px]">
      {title}
    </legend>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
  </fieldset>
);

const toWeekInput = (week: WeekHours) => ({
  days: week.map((day) => ({ weekday: day.weekday, segments: [...day.segments] })),
});

export const SettingsPage = () => {
  const { data: clinic, isLoading, isError, error, refetch } = useClinic();
  const canWrite = useCan('clinic_settings', 'write');

  const [updateProfile, savingProfile] = useUpdateProfileMutation();
  const [updateBookingPolicy, savingPolicy] = useUpdateBookingPolicyMutation();
  const [replaceHours, savingHours] = useReplaceHoursMutation();
  const [params, setParams] = useSearchParams();
  const requested = params.get('section');
  const section: SectionId = isSection(requested) ? requested : 'profile';

  const [profile, setProfile] = useState<ClinicProfileInput | undefined>(undefined);
  const [clinicName, setClinicName] = useState<string | undefined>(undefined);
  const [policy, setPolicy] = useState<BookingPolicyInput | undefined>(undefined);
  const toast = useToast();
  const [problem, setProblem] = useState<string | undefined>(undefined);

  /**
   * Seeded once, when the clinic arrives, and not re-synchronised afterwards.
   *
   * A save invalidates the clinic query, so re-seeding on every refetch would wipe
   * half-finished typing in one section every time another section was saved.
   */
  useEffect(() => {
    if (clinic === undefined) {
      return;
    }

    setClinicName(undefined);
    setProfile({
      ...(clinic.profile ?? {
        legalName: null,
        contactEmail: null,
        website: null,
        addressLine1: null,
        addressLine2: null,
        city: null,
        state: null,
        postalCode: null,
        country: null,
        mapUrl: null,
      }),
      contactPhone: clinic.organisation.clinicPhone ?? clinic.profile?.contactPhone ?? null,
    });
    setPolicy(
      clinic.bookingPolicy ?? {
        slotGranularityMinutes: null,
        minimumNoticeMinutes: null,
        maximumAdvanceDays: null,
        cancellationWindowHours: null,
        acceptsNewPatients: null,
        defaultBufferMinutes: null,
        maxPerSlot: null,
        noShowPolicy: null,
      },
    );
  }, [clinic]);

  if (isLoading) {
    return <PageSkeleton label="Loading the settings" cards={2} />;
  }

  if (isError) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert kind="danger">{errorMessage(error, 'The settings could not be loaded.')}</Alert>
        <Button
          kind="secondary"
          onClick={() => {
            void refetch();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  if (clinic === undefined || profile === undefined || policy === undefined) {
    return <PageSkeleton label="Loading the settings" cards={2} />;
  }

  const organisationId = clinic.organisation.id;
  const editedName = clinicName?.trim();
  const profileInput = {
    ...profile,
    ...(editedName === clinic.organisation.name ? {} : { name: editedName }),
  };

  const save = async (
    section: string,
    run: () => Promise<unknown>,
    parse: () => { readonly ok: true } | { readonly ok: false; readonly message: string },
  ): Promise<void> => {
    setProblem(undefined);

    const checked = parse();

    if (!checked.ok) {
      setProblem(checked.message);
      return;
    }

    try {
      await run();
      toast.success(`${section} saved`);
    } catch (caught) {
      toast.error(errorMessage(caught, 'The section was not saved.'));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <SettingsTabs
        current={section}
        onSelect={(id) => {
          setProblem(undefined);
          setParams({ section: id }, { replace: true });
        }}
      />

      <div
        role="tabpanel"
        id={panelId(section)}
        aria-labelledby={tabId(section)}
        className="flex min-w-0 flex-col gap-4"
      >
        {problem !== undefined && <Alert kind="danger">{problem}</Alert>}

        {section === 'profile' && (
          <SectionCard
            title="Clinic profile"
            description="The clinic's own details. The agent reads the address and the contact number to callers, so what is here is what a patient is told."
            footer={
              canWrite ? (
                <Button
                  loading={savingProfile.isLoading}
                  onClick={() => {
                    void save(
                      'Clinic profile',
                      () => updateProfile({ organisationId, input: profileInput }).unwrap(),
                      () => {
                        if (
                          clinic.organisation.clinicPhone !== null &&
                          !profile.contactPhone?.trim()
                        ) {
                          return { ok: false, message: 'Enter a mobile number for the clinic.' };
                        }
                        if (editedName === '') {
                          return { ok: false, message: 'Enter a clinic name.' };
                        }
                        const parsed = updateClinicProfileSchema.safeParse(profileInput);
                        return parsed.success
                          ? { ok: true }
                          : {
                              ok: false,
                              message: parsed.error.issues
                                .map((issue) => `${issue.path.join('.')} ${issue.message}`)
                                .join(' '),
                            };
                      },
                    );
                  }}
                >
                  Save clinic profile
                </Button>
              ) : undefined
            }
          >
            <FieldGroup title="Identity">
              <Field
                label="Clinic name"
                value={clinicName ?? clinic.organisation.name}
                disabled={!canWrite || savingProfile.isLoading}
                maxLength={200}
                onChange={(event) => {
                  setClinicName(event.target.value);
                }}
              />
              <Field
                label="Mobile number"
                type="tel"
                hint="The clinic number shared with patients."
                value={profile.contactPhone ?? ''}
                disabled={!canWrite || savingProfile.isLoading}
                onChange={(event) => {
                  setProfile({ ...profile, contactPhone: event.target.value });
                }}
              />
              <Field
                label="Legal name"
                value={profile.legalName ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setProfile({ ...profile, legalName: event.target.value });
                }}
              />
            </FieldGroup>

            <FieldGroup title="Contact">
              <Field
                label="Contact email"
                type="email"
                value={profile.contactEmail ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setProfile({ ...profile, contactEmail: event.target.value });
                }}
              />
              <Field
                label="Website"
                value={profile.website ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setProfile({ ...profile, website: event.target.value });
                }}
              />
            </FieldGroup>

            <FieldGroup title="Address">
              <Field
                label="Address line 1"
                value={profile.addressLine1 ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setProfile({ ...profile, addressLine1: event.target.value });
                }}
              />
              <Field
                label="Address line 2"
                value={profile.addressLine2 ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setProfile({ ...profile, addressLine2: event.target.value });
                }}
              />
              <Field
                label="City"
                value={profile.city ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setProfile({ ...profile, city: event.target.value });
                }}
              />
              <Field
                label="State"
                value={profile.state ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setProfile({ ...profile, state: event.target.value });
                }}
              />
              <Field
                label="Postal code"
                value={profile.postalCode ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setProfile({ ...profile, postalCode: event.target.value });
                }}
              />
            </FieldGroup>
          </SectionCard>
        )}

        {section === 'hours' && (
          <SectionCard
            title="Opening hours"
            description="When the clinic takes appointments. Every slot the agent and the desk can offer is calculated from these, each doctor's own hours and the booking preferences."
          >
            {clinic.organisation.openingHoursCollectedAt === null && (
              <Alert kind="warning">
                Nobody has confirmed this clinic&apos;s opening hours yet, so the agent will not
                state any and no slots can be offered. Save the week below to confirm them.
              </Alert>
            )}
            <WeeklyHoursEditor
              week={clinic.hours}
              canWrite={canWrite}
              saving={savingHours.isLoading}
              noun="The clinic"
              savedMessage="Opening hours saved"
              onSave={async (week) => {
                const parsed = clinicHoursSchema.safeParse(toWeekInput(week));
                if (!parsed.success) {
                  return parsed.error.issues.map((issue) => issue.message).join(' ');
                }
                try {
                  await replaceHours({ organisationId, input: parsed.data }).unwrap();
                  return undefined;
                } catch (caught) {
                  return errorMessage(caught, 'The opening hours were not saved.');
                }
              }}
            />
          </SectionCard>
        )}

        {section === 'doctors' && (
          <SectionCard
            title="Doctor availability"
            description="Add doctors and manage their working hours, breaks and bookable services."
          >
            <DoctorAvailability
              organisationId={organisationId}
              doctors={clinic.doctors}
              services={clinic.services}
            />
          </SectionCard>
        )}

        {section === 'booking' && (
          <SectionCard
            title="Booking preferences"
            description="Choose how and when patients can book appointments at your clinic."
            footer={
              canWrite ? (
                <Button
                  loading={savingPolicy.isLoading}
                  onClick={() => {
                    void save(
                      'Booking preferences',
                      () =>
                        updateBookingPolicy({
                          organisationId,
                          /*
                           * THE GAP AND THE NO-SHOW POLICY ARE NO LONGER ASKED (2026-12-01), so
                           * saving clears them: a value nobody can see must not keep spacing
                           * out appointments or be read to callers.
                           */
                          input: { ...policy, defaultBufferMinutes: null, noShowPolicy: null },
                        }).unwrap(),
                      () => {
                        const parsed = bookingPolicySchema.safeParse(policy);
                        return parsed.success
                          ? { ok: true }
                          : {
                              ok: false,
                              message: parsed.error.issues
                                .map((issue) => `${issue.path.join('.')} ${issue.message}`)
                                .join(' '),
                            };
                      },
                    );
                  }}
                >
                  Save booking preferences
                </Button>
              ) : undefined
            }
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <Field
                label="Slot grid, in minutes"
                hint="The gap between appointment times. For example, 15 gives 9:00, 9:15, 9:30."
                type="number"
                min={5}
                max={240}
                step={5}
                value={policy.slotGranularityMinutes ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setPolicy({
                    ...policy,
                    slotGranularityMinutes:
                      event.target.value === '' ? null : Number(event.target.value),
                  });
                }}
              />
              <Field
                label="Minimum notice, in minutes"
                hint="How soon before a time a patient can still book it. For example, 60 means at least 1 hour before."
                type="number"
                min={0}
                value={policy.minimumNoticeMinutes ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setPolicy({
                    ...policy,
                    minimumNoticeMinutes:
                      event.target.value === '' ? null : Number(event.target.value),
                  });
                }}
              />
              <Field
                label="Maximum advance, in days"
                hint="How many days ahead patients can book."
                type="number"
                min={1}
                max={365}
                value={policy.maximumAdvanceDays ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setPolicy({
                    ...policy,
                    maximumAdvanceDays:
                      event.target.value === '' ? null : Number(event.target.value),
                  });
                }}
              />
              <Field
                label="Patients per slot"
                hint="How many patients the AI receptionist can book at the same time (up to 10). Your staff can still add more."
                type="number"
                min={1}
                max={MAX_PER_SLOT_SUPPORTED}
                value={policy.maxPerSlot ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setPolicy({
                    ...policy,
                    maxPerSlot: event.target.value === '' ? null : Number(event.target.value),
                  });
                }}
              />
              <Field
                label="Cancellation window, in hours"
                hint="Patients can cancel up to this many hours before their visit without it counting as a late cancellation."
                type="number"
                min={0}
                value={policy.cancellationWindowHours ?? ''}
                disabled={!canWrite}
                onChange={(event) => {
                  setPolicy({
                    ...policy,
                    cancellationWindowHours:
                      event.target.value === '' ? null : Number(event.target.value),
                  });
                }}
              />
            </div>
          </SectionCard>
        )}
      </div>
    </div>
  );
};
