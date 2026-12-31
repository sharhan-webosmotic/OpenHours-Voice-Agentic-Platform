import { useEffect, useRef, useState } from 'react';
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
 * WHAT SOMEBODY ELSE SAVES IS TAKEN IN, FIELD BY FIELD (2026-12-31). The clinic changes the same
 * answers on its own dashboard, so a re-read clinic updates every field nobody has typed in, and a
 * save never puts an old answer back over a newer one. A field being typed in is left alone, which
 * is why `react-hook-form`'s `values` option is not used on its own: that would wipe it.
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

  // Read here because the library tracks which fields were typed in only once something asks.
  const { isDirty, dirtyFields } = form.formState;
  void dirtyFields;

  const latest = JSON.stringify(defaultValues);
  const read = useRef(latest);
  const { reset } = form;
  useEffect(() => {
    if (read.current !== latest) {
      read.current = latest;
      reset(JSON.parse(latest) as DefaultValues<TForm>, {
        keepDirtyValues: true,
        keepDirty: true,
        keepErrors: true,
      });
    }
  }, [latest, reset]);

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
      dirty: isDirty,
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
