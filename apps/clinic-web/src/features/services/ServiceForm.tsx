import { useState } from 'react';
import { useForm, type UseFormRegister } from 'react-hook-form';
import { serviceSchema, type ServiceInput } from '@clinicai/shared';
import type { ServiceView } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { Overlay } from '../../components/ui/Overlay';
import { applyServerErrors } from '../../lib/problem';
import { useCreateServiceMutation, useUpdateServiceMutation } from '../clinic/api';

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
 */

/** One yes-or-no setting, with what it means under it. */
const Choice = ({
  label,
  hint,
  ...input
}: {
  readonly label: string;
  readonly hint: string;
} & ReturnType<UseFormRegister<ServiceFormValues>>) => (
  <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-surface-muted px-4 py-3">
    <input type="checkbox" className="mt-0.5 size-4 accent-accent" {...input} />
    <span className="flex flex-col gap-0.5">
      <span className="font-semibold text-default text-sm">{label}</span>
      <span className="text-muted text-xs">{hint}</span>
    </span>
  </label>
);

/**
 * A duration nobody is shown (2026-12-01): an unbookable service hides the field, so an empty or
 * odd value there must not block the save. The one typed is kept when it is usable, then the
 * service's own, then 15 minutes, which is only stored, never used, until it is made bookable.
 */
const unbookedDuration = (typed: number, service: ServiceView | undefined): number =>
  Number.isInteger(typed) && typed >= 5 && typed <= 480 ? typed : (service?.durationMinutes ?? 15);

type ServiceFormValues = {
  readonly name: string;
  readonly durationMinutes: number;
  readonly priceRupees: string;
  readonly active: boolean;
  readonly bookable: boolean;
  readonly priceAtVisit: boolean;
};

export const ServiceForm = ({
  organisationId,
  service,
  onClose,
}: {
  readonly organisationId: string;
  /** Absent for a new service. */
  readonly service?: ServiceView | undefined;
  readonly onClose: () => void;
}) => {
  const [createService, creating] = useCreateServiceMutation();
  const [updateService, updating] = useUpdateServiceMutation();
  const [formError, setFormError] = useState<string | undefined>(undefined);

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
      active: service?.active ?? true,
      bookable: service?.bookable ?? true,
      priceAtVisit: service?.priceAtVisit ?? false,
    },
  });
  const priceAtVisit = watch('priceAtVisit');
  const bookable = watch('bookable');

  const submit = handleSubmit(async (values) => {
    setFormError(undefined);

    const input: ServiceInput = {
      name: values.name.trim(),
      durationMinutes: values.bookable
        ? Number(values.durationMinutes)
        : unbookedDuration(Number(values.durationMinutes), service),
      // A price decided at the visit has no fixed price, whatever the hidden field still holds.
      priceMinor:
        values.priceAtVisit || values.priceRupees.trim() === ''
          ? null
          : Math.round(Number(values.priceRupees) * 100),
      active: values.active,
      bookable: values.bookable,
      priceAtVisit: values.priceAtVisit,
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

      onClose();
    } catch (error) {
      setFormError(applyServerErrors(error, setError, 'The service was not saved.'));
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

        <Choice
          label="Price decided at the visit"
          hint="For charges such as medicines. There is no fixed price: the amount is entered when the visit is marked as visited."
          {...register('priceAtVisit')}
        />

        {!priceAtVisit && (
          <div className="sm:max-w-[calc(50%-0.5rem)]">
            <Field
              label="Price in rupees"
              hint="Optional. Leave it empty if the clinic has not set a price."
              type="number"
              min={0}
              step={1}
              error={errors.priceRupees?.message}
              {...register('priceRupees')}
            />
          </div>
        )}

        <Choice
          label="Bookable"
          hint="Offered by the AI receptionist and at the front desk. Leave it off for a charge that is only added at a visit, such as medicines."
          {...register('bookable')}
        />

        {/*
         * ONLY FOR A BOOKABLE SERVICE (2026-12-01), under the checkbox that asks for it: a length
         * means nothing for a charge such as medicines, which is never put on the calendar.
         */}
        {bookable && (
          <div className="sm:max-w-[calc(50%-0.5rem)]">
            <Field
              label="Duration in minutes"
              hint="How long the appointment takes. It is what the slot grid is built from."
              type="number"
              min={5}
              max={480}
              step={5}
              error={errors.durationMinutes?.message}
              {...register('durationMinutes', { valueAsNumber: true })}
            />
          </div>
        )}

        <Choice
          label="Active"
          hint="In use at the clinic. An inactive service is not booked or charged."
          {...register('active')}
        />
      </form>
    </Overlay>
  );
};
