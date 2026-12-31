import { Field } from '../../../components/ui/Field';
import type { AddOwner } from './useAddOwner';

/** The two things an owner's sign-in needs. */
export const OwnerFields = ({ form }: Pick<AddOwner, 'form'>) => {
  const { fullName, email } = form.formState.errors;

  return (
    <>
      <Field
        label="Owner's full name"
        autoComplete="off"
        error={fullName?.message}
        {...form.register('fullName')}
      />
      <Field
        label="Owner's email address"
        type="email"
        autoComplete="off"
        hint="They sign in to the clinic dashboard with it."
        error={email?.message}
        {...form.register('email')}
      />
    </>
  );
};
