import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate } from 'react-router';
import type { HandedOverSignIn } from '@clinicai/api-client';
import {
  READ_ONLY_GRANTS,
  createClinicOwnerSchema,
  type CreateClinicOwnerInput,
} from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Field } from '../../components/ui/Field';
import { useToast } from '../../components/ui/Toast';
import { useTeamPasswords } from '../../lib/teamApi';
import { zodResolver } from '../../lib/zodResolver';
import { applyServerErrors } from '../clinics/useClinics';
import { AccessFields, type AccessDraft } from './AccessFields';
import { PasswordNotEmailed } from './PasswordNotEmailed';

/** Adds somebody to the ClinicAI team, with what they may do decided before they first sign in. */
export const AddMemberPage = () => {
  const { add } = useTeamPasswords();
  const toast = useToast();
  const [access, setAccess] = useState<AccessDraft>({
    role: 'INTERNAL_ADMIN',
    grants: READ_ONLY_GRANTS,
  });
  const [failure, setFailure] = useState<string>();
  const [created, setCreated] = useState<HandedOverSignIn>();
  const [finished, setFinished] = useState(false);
  const { register, handleSubmit, setError, formState } = useForm<CreateClinicOwnerInput>({
    // The same two fields, with the same limits, for every sign-in.
    resolver: zodResolver<CreateClinicOwnerInput>(createClinicOwnerSchema),
    defaultValues: { fullName: '', email: '' },
  });
  const { fullName, email } = formState.errors;

  const submit = handleSubmit(async (input) => {
    setFailure(undefined);
    try {
      const added = await add({
        ...input,
        role: access.role,
        grants: access.role === 'SUPER_ADMIN' ? {} : access.grants,
      });
      if (added.delivery === 'EMAILED') {
        toast.success(`${added.fullName} was added. Their sign-in was emailed to ${added.email}.`);
        setFinished(true);
      } else {
        setCreated(added);
      }
    } catch (caught) {
      setFailure(applyServerErrors(caught, setError));
    }
  });

  if (finished) {
    return <Navigate to="/team" replace />;
  }

  return (
    <div className="flex flex-col gap-5">
      <h1 className="m-0 font-bold text-default text-xl tracking-[-0.4px]">Add a person</h1>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <Card className="flex flex-col gap-4">
          <h2 className="m-0 font-semibold text-default text-md">Who they are</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Full name"
              autoComplete="off"
              error={fullName === undefined ? undefined : 'Enter their full name.'}
              {...register('fullName')}
            />
            <Field
              label="Email address"
              type="email"
              autoComplete="off"
              hint="Their temporary password is emailed here. You get a confirmation email too."
              error={email?.type === 'server' ? email.message : email && 'Enter an email address.'}
              {...register('email')}
            />
          </div>
        </Card>
        <Card className="flex flex-col gap-4">
          <h2 className="m-0 font-semibold text-default text-md">What they can do</h2>
          <AccessFields draft={access} onChange={setAccess} />
        </Card>
        {failure !== undefined && <Alert kind="danger">{failure}</Alert>}
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" loading={formState.isSubmitting}>
            Add this person
          </Button>
          <Link
            to="/team"
            className="inline-flex min-h-10 items-center font-semibold text-muted text-sm hover:underline"
          >
            Cancel
          </Link>
        </div>
      </form>
      {created !== undefined && (
        <PasswordNotEmailed
          handedOver={created}
          onClose={() => {
            setCreated(undefined);
            setFinished(true);
          }}
        />
      )}
    </div>
  );
};
