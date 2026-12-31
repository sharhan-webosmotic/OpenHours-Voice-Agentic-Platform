import { useState } from 'react';
import { useForm, type UseFormReturn } from 'react-hook-form';
import { createClinicOwnerSchema, type CreateClinicOwnerInput } from '@clinicai/shared';
import type { CreatedClinicOwner } from '@clinicai/api-client';
import { clinicsApi } from '../../../lib/clinicsApi';
import { zodResolver } from '../../../lib/zodResolver';
import { applyServerErrors, useSaveSection } from '../useClinics';

export type AddOwner = {
  readonly form: UseFormReturn<CreateClinicOwnerInput>;
  readonly submit: () => Promise<void>;
  readonly saving: boolean;
  readonly error: string | undefined;
  /** The new sign-in, with its temporary password, until `forget` is called. */
  readonly created: CreatedClinicOwner | undefined;
  readonly forget: () => void;
};

/**
 * Creates the clinic owner's sign-in, for the setup and for the clinic's own section alike.
 *
 * THE PASSWORD IS HELD HERE AND NOWHERE ELSE (D-003): not in the store, not in any cache. It is
 * gone when the dialog showing it is closed, and the server keeps only a hash.
 */
export const useAddOwner = (clinicId: string): AddOwner => {
  const [error, setError] = useState<string>();
  const [created, setCreated] = useState<CreatedClinicOwner>();
  const save = useSaveSection<CreateClinicOwnerInput, CreatedClinicOwner>(
    clinicId,
    clinicsApi.createOwner,
  );
  const form = useForm<CreateClinicOwnerInput>({
    resolver: zodResolver<CreateClinicOwnerInput>(createClinicOwnerSchema),
    defaultValues: { fullName: '', email: '' },
  });

  return {
    form,
    saving: save.isPending,
    error,
    created,
    submit: form.handleSubmit(async (input) => {
      setError(undefined);
      try {
        setCreated(await save.mutateAsync(input));
        form.reset();
      } catch (caught) {
        setError(applyServerErrors(caught, form.setError));
      }
    }),
    forget: () => {
      setCreated(undefined);
    },
  };
};
