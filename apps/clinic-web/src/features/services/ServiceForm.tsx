import { useId, useState } from 'react';
import { useForm, type UseFormRegister } from 'react-hook-form';
import { VISIT_RULES, serviceSchema, type ServiceInput, type VisitRule } from '@clinicai/shared';
import type { DoctorView, ServiceView } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { SelectField } from '../../components/ui/Input';
import { MultiSelect } from '../../components/ui/MultiSelect';
import { Overlay } from '../../components/ui/Overlay';
import { Toggle } from '../../components/ui/Toggle';
import { applyServerErrors } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import { useCreateServiceMutation, useUpdateServiceMutation } from '../clinic/api';
import { VISIT_RULE_LABELS } from './catalogue';

/**
 * Add and edit a service, from `docs/prototype/laptop-13-service-form.png`.
 *
 * ─── THE PRICE IS IN RUPEES HERE AND PAISE EVERYWHERE ELSE ──────────────────────
 *
 * Money is stored in integer minor units (root CLAUDE.md), and a receptionist types rupees.
 * The conversion happens at this edge and nowhere else: the field takes `1200`, the request
 * carries `120000`. Doing it anywhere deeper would mean two places that both think they know
 * the unit, which is how a clinic's prices end up a hundred times too large.
 *
 * AN EMPTY PRICE IS "NOT SET", NOT ZERO. A clinic that has not decided what to charge is a
 * different thing from one that charges nothing, and the schema's nullable `priceMinor` keeps
 * them apart.
 *
 * ─── ACTIVE, BOOKABLE AND PRICED AT THE VISIT ARE THREE QUESTIONS (D-031) ───────
 *
 * The checkbox that read "Bookable" used to set `active`. It is now "Active": whether the
 * clinic uses the service at all. "Bookable" is its own flag, so a charge such as medicines can
 * be in use at a visit without ever being offered for booking. "Price decided at the visit"
 * takes the fixed price away: the desk enters the amount when it closes the visit.
 *
 * ACTIVE IS NO LONGER ASKED HERE (2026-12-04). A new service is active, and an edit keeps the
 * service's current state: the card's Deactivate and Activate button is the one place it
 * changes, so the form and the card cannot disagree about it.
 *
 * ─── THE CONSULTATION RULE (client requirements, 2026-12-10) ────────────────────
 *
 * A consultation service says which visit it is: a first visit or a follow-up, with or without
 * an angiography, a follow-up's longest gap since the last visit, and an advance. The server
 * picks the caller's consultation by this rule and the agent quotes its price only when asked,
 * so a price is changed here and never in the agent's prompt. The gap is asked in months,
 * because that is how the rule counts it, and the advance in rupees, like the price.
 */

/**
 * One yes-or-no setting as a single compact line (2026-12-01): a toggle and its label, set
 * just above the field it governs, rather than a panel of its own.
 */
const InlineToggle = ({
  label,
  ...input
}: { readonly label: string } & ReturnType<UseFormRegister<ServiceFormValues>>) => (
  <label className="inline-flex w-fit cursor-pointer items-center gap-2 font-semibold text-default text-xs">
    <Toggle {...input} />
    {label}
  </label>
);

/**
 * A duration nobody is shown (2026-12-01): an unbookable service hides the field, so an empty or
 * odd value there must not block the save. The one typed is kept when it is usable, then the
 * service's own, then 15 minutes, which is only stored, never used, until it is made bookable.
 */
const unbookedDuration = (typed: number, service: ServiceView | undefined): number =>
  Number.isInteger(typed) && typed >= 5 && typed <= 480 ? typed : (service?.durationMinutes ?? 15);

/**
 * Whether a doctor offers this service, the reverse of the doctor's own list (2026-12-04). A
 * doctor with no list offers every bookable service, so they start selected, a new service
 * included: that is what the clinic gets if nobody touches the dropdown.
 */
const offersService = (doctor: DoctorView, service: ServiceView | undefined): boolean =>
  doctor.serviceIds === null ||
  doctor.serviceIds === undefined ||
  (service !== undefined && doctor.serviceIds.includes(service.id));

const sameMembers = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id));

type ServiceFormValues = {
  readonly name: string;
  readonly durationMinutes: number;
  readonly priceRupees: string;
  readonly bookable: boolean;
  readonly priceAtVisit: boolean;
  readonly offeredToCallers: boolean;
  readonly bookedByCallback: boolean;
  readonly followUpMonths: string;
  readonly advanceRupees: string;
};

/** Empty is "not set", never zero, for the gap and the advance alike. */
const blank = (value: string | undefined): boolean => (value ?? '').trim() === '';

export const ServiceForm = ({
  organisationId,
  service,
  doctors: allDoctors,
  onClose,
}: {
  readonly organisationId: string;
  /** Absent for a new service. */
  readonly service?: ServiceView | undefined;
  readonly doctors: readonly DoctorView[];
  readonly onClose: () => void;
}) => {
  // An inactive doctor gets no services (2026-12-04), so is not offered here; the API refuses it.
  const activeDoctors = allDoctors.filter((doctor) => doctor.active);
  const [initialDoctors] = useState(() =>
    activeDoctors.filter((doctor) => offersService(doctor, service)).map((doctor) => doctor.id),
  );
  const [doctorIds, setDoctorIds] = useState<readonly string[]>(initialDoctors);
  const [createService, creating] = useCreateServiceMutation();
  const [updateService, updating] = useUpdateServiceMutation();
  const [formError, setFormError] = useState<string | undefined>(undefined);
  const toast = useToast();

  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ServiceFormValues>({
    defaultValues: {
      name: service?.name ?? '',
      durationMinutes: service?.durationMinutes ?? 30,
      priceRupees:
        service?.priceMinor === null || service?.priceMinor === undefined
          ? ''
          : String(service.priceMinor / 100),
      bookable: service?.bookable ?? true,
      priceAtVisit: service?.priceAtVisit ?? false,
      offeredToCallers: service?.offeredToCallers ?? true,
      bookedByCallback: service?.bookedByCallback ?? false,
      followUpMonths:
        service?.followUpWithinMonths === null || service?.followUpWithinMonths === undefined
          ? ''
          : String(service.followUpWithinMonths),
      advanceRupees:
        service?.advanceMinor === null || service?.advanceMinor === undefined
          ? ''
          : String(service.advanceMinor / 100),
    },
  });
  const [visitRule, setVisitRule] = useState<VisitRule | ''>(service?.visitRule ?? '');
  const followUp = visitRule === 'FOLLOW_UP';
  const priceAtVisit = watch('priceAtVisit');
  const bookable = watch('bookable');
  // Only a service that is in use and bookable is offered by doctors; the API refuses the rest.
  const assignable = bookable && (service?.active ?? true);
  const doctorsId = useId();
  /*
   * ONE DOCTOR, NO CHOICE (2026-12-04). With a single active doctor there is nobody else to give the
   * service to, so the dropdown is not shown and every bookable service is that doctor's.
   */
  const onlyDoctor = activeDoctors.length === 1 ? activeDoctors[0] : undefined;
  const chosenDoctors = onlyDoctor === undefined ? doctorIds : [onlyDoctor.id];

  const submit = handleSubmit(async (values) => {
    setFormError(undefined);

    // Sent only when the selection changed, so a rename does not rewrite every doctor's list.
    const assignDoctors = assignable && !sameMembers(chosenDoctors, initialDoctors);

    const input: ServiceInput = {
      ...(assignDoctors ? { doctorIds: [...chosenDoctors] } : {}),
      name: values.name.trim(),
      durationMinutes: values.bookable
        ? Number(values.durationMinutes)
        : unbookedDuration(Number(values.durationMinutes), service),
      // A price decided at the visit has no fixed price, whatever the hidden field still holds.
      // A disabled field submits nothing, hence the fallback to empty.
      priceMinor:
        values.priceAtVisit || (values.priceRupees ?? '').trim() === ''
          ? null
          : Math.round(Number(values.priceRupees) * 100),
      active: service?.active ?? true,
      bookable: values.bookable,
      priceAtVisit: values.priceAtVisit,
      offeredToCallers: values.offeredToCallers,
      bookedByCallback: values.bookedByCallback,
      visitRule: visitRule === '' ? null : visitRule,
      // Only a follow-up has a gap. A disabled field submits nothing, hence the blank check.
      followUpWithinMonths:
        followUp && !blank(values.followUpMonths) ? Number(values.followUpMonths) : null,
      advanceMinor: blank(values.advanceRupees)
        ? null
        : Math.round(Number(values.advanceRupees) * 100),
    };

    /**
     * Parsed against the SHARED schema before sending, so the form refuses what the API
     * would refuse and says the same thing about it. Without this the price conversion above
     * could send a fraction of a paisa and the failure would arrive as a server error.
     */
    const parsed = serviceSchema.safeParse(input);

    if (!parsed.success) {
      setFormError(parsed.error.issues.map((issue) => issue.message).join(' '));
      return;
    }

    try {
      if (service === undefined) {
        await createService({ organisationId, input: parsed.data }).unwrap();
      } else {
        await updateService({
          organisationId,
          serviceId: service.id,
          input: parsed.data,
        }).unwrap();
      }

      toast.success(service === undefined ? 'Service added' : 'Service updated');
      onClose();
    } catch (error) {
      // Field errors land on their fields; what is left is the toast. A schema refusal before
      // sending stays inline above the form.
      setFormError(undefined);
      const unmapped = applyServerErrors(error, setError, 'The service was not saved.');
      if (unmapped !== undefined) {
        toast.error(unmapped);
      }
    }
  });

  const saving = isSubmitting || creating.isLoading || updating.isLoading;

  return (
    <Overlay
      eyebrow={service === undefined ? 'NEW SERVICE' : 'EDIT SERVICE'}
      title={service === undefined ? 'Add service' : 'Edit service'}
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            loading={saving}
            onClick={() => {
              void submit();
            }}
          >
            Save service
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {formError !== undefined && <Alert kind="danger">{formError}</Alert>}

        <Field
          label="Service name"
          error={errors.name?.message}
          {...register('name', { required: 'is required' })}
        />

        {/*
         * A FIXED HEIGHT (2026-12-01). Each field is always there and is disabled when its
         * toggle says it does not apply, so the modal never grows or shrinks as one is switched.
         * Each toggle sits on the line above the field it governs.
         */}
        <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2.5">
            <InlineToggle label="Price decided at the visit" {...register('priceAtVisit')} />
            <Field
              label="Price in rupees"
              hint={
                priceAtVisit
                  ? 'Entered when the visit is marked as visited.'
                  : 'Leave it empty if no price is set.'
              }
              type="number"
              min={0}
              step={1}
              placeholder={priceAtVisit ? 'At the visit' : undefined}
              disabled={priceAtVisit}
              error={errors.priceRupees?.message}
              {...register('priceRupees')}
            />
          </div>

          <div className="flex flex-col gap-2.5">
            <InlineToggle label="Bookable" {...register('bookable')} />
            <Field
              label="Duration in minutes"
              hint={
                bookable
                  ? 'How long the appointment takes.'
                  : 'Not booked, so no duration is needed.'
              }
              type="number"
              min={5}
              max={480}
              step={5}
              disabled={!bookable}
              error={errors.durationMinutes?.message}
              {...register('durationMinutes', { valueAsNumber: true })}
            />
          </div>
        </div>

        <div className="flex flex-col gap-4 border-border-chrome border-t pt-4">
          <SelectField
            label="Consultation type"
            hint="The voice agent picks this service for a caller by this rule, and says its price only when asked."
            placeholder="Not a consultation"
            options={VISIT_RULES.map((rule) => ({ value: rule, label: VISIT_RULE_LABELS[rule] }))}
            value={visitRule}
            onChange={(value) => {
              setVisitRule(VISIT_RULES.find((rule) => rule === value) ?? '');
            }}
          />
          <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
            <Field
              label="Follow-up gap in months"
              hint={
                followUp
                  ? 'The longest time since the last visit it covers. 18 is 1.5 years. Empty is no limit.'
                  : 'Only for a follow-up.'
              }
              type="number"
              min={1}
              max={1200}
              step={1}
              disabled={!followUp}
              error={errors.followUpMonths?.message}
              {...register('followUpMonths')}
            />
            <Field
              label="Advance in rupees"
              hint="Taken when the booking is made. Leave it empty if there is none."
              type="number"
              min={0}
              step={1}
              error={errors.advanceRupees?.message}
              {...register('advanceRupees')}
            />
          </div>
        </div>

        {/*
         * THE VOICE AGENT (2026-12-10, D-038). A service kept off the lists the agent reads out
         * is still confirmed when a caller names it. A service booked by callback gets no slots
         * from the agent: the caller is told the reception will call them back.
         */}
        <div className="flex flex-col gap-2.5 border-border-chrome border-t pt-4">
          <InlineToggle label="Mention to callers" {...register('offeredToCallers')} />
          <InlineToggle label="Booked by callback" {...register('bookedByCallback')} />
          <small className="text-muted text-xs">
            Turn off mentioning for a service the voice agent should confirm only when a caller asks
            for it by name. A service booked by callback is never given times by the agent: the
            reception calls the caller back.
          </small>
        </div>

        {onlyDoctor === undefined && (
          <div className="flex flex-col gap-1.5 border-border-chrome border-t pt-4">
            <label htmlFor={doctorsId} className="font-semibold text-default text-xs">
              Doctors
            </label>
            <MultiSelect
              id={doctorsId}
              describedBy={`${doctorsId}-hint`}
              values={doctorIds}
              onChange={setDoctorIds}
              allLabel="All doctors"
              placeholder={
                activeDoctors.length === 0 ? 'No active doctors yet' : 'No doctor offers it'
              }
              disabled={!assignable || activeDoctors.length === 0}
              options={activeDoctors.map((doctor) => ({
                value: doctor.id,
                label: doctor.fullName,
              }))}
            />
            <small id={`${doctorsId}-hint`} className="text-muted text-xs">
              {assignable
                ? 'Who can be booked for it. A doctor who offers every service starts selected. Taking one off gives them a fixed list without this service.'
                : 'Only an active, bookable service is offered by doctors.'}
            </small>
          </div>
        )}
      </form>
    </Overlay>
  );
};
