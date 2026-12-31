import type { ClinicUserView } from '@clinicai/api-client';
import { Badge } from '../../../components/ui/Table';
import { OwnerFields } from '../sections/OwnerFields';
import { TemporaryPassword } from '../../../components/ui/TemporaryPassword';
import { useAddOwner } from '../sections/useAddOwner';
import { StepCard, type StepProps } from './StepCard';
import { useStepSave } from './useStepSave';

const Added = ({ owner }: { readonly owner: ClinicUserView }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-muted p-4">
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="font-semibold text-default text-sm">{owner.fullName}</span>
      <span className="break-all text-muted text-xs">{owner.email}</span>
    </div>
    <Badge kind={owner.lastSignInAt === null ? 'warning' : 'success'}>
      {owner.lastSignInAt === null ? 'Not signed in yet' : 'Has signed in'}
    </Badge>
  </div>
);

/** The owner's sign-in, whose temporary password is shown before the path goes on. */
export const OwnerStep = ({
  clinic,
  flow,
  owner,
}: StepProps & { readonly owner: ClinicUserView | undefined }) => {
  const add = useAddOwner(clinic.organisation.id);
  const { saving, error, save } = useStepSave(flow);
  const typed = owner === undefined && add.form.formState.isDirty;
  const goOn = (): Promise<void> => save(() => Promise.resolve(undefined));
  const onSave = (): Promise<void> => (typed ? add.submit() : goOn());

  return (
    <StepCard
      title="Who runs the clinic?"
      help="This makes their sign-in for the clinic dashboard. They can then fill in their address, hours, doctors and services themselves, or you can do it here."
      flow={flow}
      unsaved={typed}
      saving={saving || add.saving}
      error={error ?? add.error}
      onSave={onSave}
    >
      {owner === undefined ? (
        <form
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void onSave();
          }}
        >
          <OwnerFields form={add.form} />
          {/* Enter sends it. The button people press is the step's own. */}
          <button type="submit" hidden disabled={saving || add.saving} />
        </form>
      ) : (
        <Added owner={owner} />
      )}
      {add.created !== undefined && (
        <TemporaryPassword
          created={add.created}
          onClose={() => {
            add.forget();
            void goOn();
          }}
        />
      )}
    </StepCard>
  );
};
