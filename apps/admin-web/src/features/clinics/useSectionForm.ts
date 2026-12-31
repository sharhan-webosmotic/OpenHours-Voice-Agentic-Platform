import { useState } from 'react';
import { useForm, type DefaultValues, type FieldValues, type UseFormReturn } from 'react-hook-form';
import type { ZodType } from 'zod';
import { useToast } from '../../components/ui/Toast';
import { zodResolver } from '../../lib/zodResolver';
import type { SectionForm } from './SectionCard';
import { applyServerErrors } from './useClinics';

/**
 * One section's form: validation against the shared schema, submit, discard, and the states a
 * save can be in. A success is a toast; a failure stays beside the Save button.
 *
 * Nine sections need the same wiring, and writing it nine times is how one of them ends up
 * without a failure message or with a submit that can be pressed twice.
 *
 * IT RESETS TO THE PARSED VALUES AFTER A SUCCESSFUL SAVE, NOT TO THE RAW INPUT. The shared
 * schemas transform as well as validate: a phone number typed as `98765 43210` is stored as
 * `+919876543210` and an email is lower-cased. Resetting to what was typed would leave the
 * form showing something different from what is now stored, and the next save would send
 * the typed form again.
 *
 * IT DOES NOT TRACK SERVER STATE. The form is initialised from the clinic query once, and
 * `react-hook-form`'s `values` option is deliberately not used: that would re-synchronise
 * the form on every refetch, and since saving any section invalidates the whole clinic, a
 * save in one section would wipe half-finished typing in another.
 */
export const useSectionForm = <TInput extends FieldValues, TForm extends FieldValues = TInput>({
  schema,
  defaultValues,
  save,
  successMessage,
  toForm,
}: {
  /** Parses what the form holds into what is sent. */
  readonly schema: ZodType;
  readonly defaultValues: DefaultValues<TForm>;
  readonly save: (input: TInput) => Promise<unknown>;
  readonly successMessage: string;
  /**
   * For a section whose fields hold something other than what is sent (2026-12-02): a list
   * edited as lines of text. Turns the saved values back into what the fields hold. Without
   * it, the form library writes an array into a text box joined with commas, and the next
   * save reads `hi-IN,en-IN` as one language.
   */
  readonly toForm?: (saved: TInput) => TForm;
}): {
  readonly form: UseFormReturn<TForm>;
  /** What `SectionCard` needs to draw the save bar. */
  readonly section: SectionForm;
} => {
  const toast = useToast();
  const form = useForm<TForm>({
    resolver: zodResolver<TForm>(schema),
    defaultValues,
  });

  const [error, setError] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  const submit = form.handleSubmit(async (values) => {
    setError(undefined);
    setSaving(true);

    // The resolver hands over the schema's output, which is what is sent, not what the
    // fields hold. The two types are the same except for a section that passes `toForm`.
    const parsed = values as unknown as TInput;

    try {
      await save(parsed);
      toast.success(successMessage);
      // The parsed values, so the form shows what was stored rather than what was typed.
      form.reset(toForm === undefined ? values : toForm(parsed));
    } catch (caught) {
      setError(
        applyServerErrors(caught, form.setError) ??
          'The section was not saved. Check the fields marked below.',
      );
    } finally {
      setSaving(false);
    }
  });

  return {
    form,
    section: {
      dirty: form.formState.isDirty,
      saving,
      error,
      submit: () => {
        void submit();
      },
      discard: () => {
        form.reset();
        setError(undefined);
      },
    },
  };
};
