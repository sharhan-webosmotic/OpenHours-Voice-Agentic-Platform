import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Check } from 'lucide-react';
import { useNavigate } from 'react-router';
import {
  SUGGESTED_TIME_ZONES,
  createOrganisationSchema,
  type CreateOrganisationInput,
} from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Field } from '../../components/ui/Field';
import { useAllows } from '../../lib/useCan';
import { zodResolver } from '../../lib/zodResolver';
import { SetupFrame } from './setup/SetupFrame';
import { SETUP_STEPS, setupPath } from './setup/setupSteps';
import { WithPreview } from './setup/WithPreview';
import { applyServerErrors, useCreateClinic } from './useClinics';

/**
 * The first page of the setup: the three things a clinic cannot exist without.
 *
 * ONLY THREE, AND THEN IT EXISTS. The rest arrives over several conversations, so the clinic is
 * created here and every later step fills in a clinic that is already there. Leaving half way
 * loses nothing, and the setup opens again where it stopped.
 *
 * THE DOUBLE SUBMIT IS GUARDED TWICE. `Button` disables itself while `loading`, so the
 * control cannot be pressed again, and that is a courtesy rather than a control: a slow
 * network, a double click landing before React re-renders, or a browser retry all produce a
 * second POST the server cannot distinguish by intent. The real guard is the unique index on
 * the clinic name, which answers the second request with a 409 that this form shows.
 */
const READY_LIST = [
  "The owner's name and email",
  'The address and opening hours',
  'Doctors, services and prices',
  'The languages callers speak',
  'Whether calls may be recorded',
] as const;

/** What the next pages ask for, so it can be collected in one go. */
const HaveReady = () => (
  <aside className="flex flex-col gap-4 rounded-card border border-border-chrome/70 bg-surface-muted p-5">
    <h3 className="m-0 font-semibold text-default text-sm">Good to have ready</h3>
    <ul className="m-0 flex list-none flex-col gap-3 p-0 text-muted text-sm">
      {READY_LIST.map((line) => (
        <li key={line} className="flex items-start gap-2.5">
          <Check
            size={16}
            strokeWidth={3}
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-accent"
          />
          {line}
        </li>
      ))}
    </ul>
    <p className="m-0 text-muted text-xs leading-relaxed">
      Something missing? Skip it. The owner can add it later, and the setup waits.
    </p>
  </aside>
);

export const CreateClinicPage = () => {
  const navigate = useNavigate();
  const allows = useAllows();
  const create = useCreateClinic();
  const [formError, setFormError] = useState<string | undefined>(undefined);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateOrganisationInput>({
    resolver: zodResolver<CreateOrganisationInput>(createOrganisationSchema),
    defaultValues: { name: '', timezone: SUGGESTED_TIME_ZONES[0], clinicPhone: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(undefined);

    try {
      const created = await create.mutateAsync(values);
      // Straight on to the next question, for the clinic that now exists.
      void navigate(setupPath(created.organisationId));
    } catch (error) {
      setFormError(applyServerErrors(error, setError));
    }
  });

  return (
    <SetupFrame
      title="Add a clinic"
      leave={{ to: '/clinics', label: 'Cancel' }}
      current="clinic"
      items={[
        { key: 'clinic', title: 'Clinic', done: false },
        ...SETUP_STEPS.filter(({ needs }) =>
          needs.every(([area, action]) => allows(area, action)),
        ).map(({ slug, title }) => ({ key: slug, title, done: false })),
      ]}
    >
      <WithPreview preview={<HaveReady />}>
        <Card className="min-w-0">
          <form
            onSubmit={(event) => {
              void onSubmit(event);
            }}
            className="flex flex-col gap-7"
            noValidate
          >
            <div className="flex flex-col gap-2">
              <h2 className="m-0 font-bold text-default text-xl tracking-[-0.4px]">
                Which clinic is it?
              </h2>
              <p className="m-0 max-w-prose text-muted text-sm leading-relaxed">
                Three details, and the clinic exists. The next pages ask one thing at a time, and
                you can stop at any of them.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Field
                  label="Clinic name"
                  placeholder="Sunrise Dental"
                  hint="As patients know it. Two clinics cannot share a name."
                  error={errors.name?.message}
                  {...register('name')}
                />
              </div>
              <Field
                label="Clinic phone number"
                type="tel"
                placeholder="98765 43210"
                hint="The clinic's own line, for callers who need a person."
                error={errors.clinicPhone?.message}
                {...register('clinicPhone')}
              />
              <Field
                label="Time zone"
                placeholder="Asia/Kolkata"
                hint="Already right for a clinic in India."
                error={errors.timezone?.message}
                {...register('timezone')}
              />
            </div>

            {formError !== undefined && <Alert kind="danger">{formError}</Alert>}
            <div className="flex justify-end border-border-chrome border-t pt-5">
              {/* Disabled while in flight, so the button cannot produce a second request. */}
              <Button type="submit" size="lg" loading={isSubmitting || create.isPending}>
                Create and continue
              </Button>
            </div>
          </form>
        </Card>
      </WithPreview>
    </SetupFrame>
  );
};
