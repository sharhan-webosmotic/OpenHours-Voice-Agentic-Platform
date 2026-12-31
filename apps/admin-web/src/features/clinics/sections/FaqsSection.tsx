import { useState } from 'react';
import { Plus } from 'lucide-react';
import { clinicFaqsSchema, type ClinicFaqsInput } from '@clinicai/shared';
import type { ClinicDetailView } from '@clinicai/api-client';
import { Button } from '../../../components/ui/Button';
import { Field } from '../../../components/ui/Field';
import { TextAreaField } from '../../../components/ui/Input';
import { useToast } from '../../../components/ui/Toast';
import { Toggle } from '../../../components/ui/Toggle';
import { clinicsApi } from '../../../lib/clinicsApi';
import { SectionCard } from '../SectionCard';
import { useDraft } from '../useDraft';
import { applyServerErrors, useSaveSection } from '../useClinics';

/**
 * Answers the clinic wants given verbatim.
 *
 * SAVED AS A WHOLE LIST, in the order shown, because the order is the data: it is the order
 * the rendered prompt presents them in. Editing one entry therefore submits all of them,
 * which is also what makes removing one actually remove it rather than leaving an orphan.
 *
 * SWITCHING AN ANSWER OFF KEEPS IT. A clinic that stops offering something usually wants the
 * wording back later, and an inactive answer is excluded from the prompt entirely, so
 * leaving it stored costs nothing and deleting it loses work.
 *
 * Local state rather than a field array, for the same reason as the hours section: a list of
 * pairs with an add and a remove is less code written directly than wired through a form
 * library, and the shared schema still validates the payload.
 */

type Draft = { readonly question: string; readonly answer: string; readonly active: boolean };

export const FaqsSection = ({
  clinic,
  canWrite,
}: {
  readonly clinic: ClinicDetailView;
  readonly canWrite: boolean;
}) => {
  const {
    draft: drafts,
    dirty,
    setDraft: setDrafts,
    discard,
    settle,
  } = useDraft<readonly Draft[]>(() =>
    clinic.faqs.map((faq) => ({ question: faq.question, answer: faq.answer, active: faq.active })),
  );
  const [error, setError] = useState<string | undefined>(undefined);
  const toast = useToast();

  const save = useSaveSection<ClinicFaqsInput>(clinic.organisation.id, clinicsApi.saveFaqs);

  const update = (index: number, changes: Partial<Draft>): void => {
    setDrafts((previous) =>
      previous.map((draft, position) => (position === index ? { ...draft, ...changes } : draft)),
    );
  };

  const submit = (): void => {
    setError(undefined);

    const parsed = clinicFaqsSchema.safeParse({ faqs: drafts });

    if (!parsed.success) {
      setError(parsed.error.issues.map((issue) => issue.message).join(' '));
      return;
    }

    save
      .mutateAsync(parsed.data)
      .then(() => {
        settle(drafts);
        toast.success(drafts.length === 0 ? 'All answers removed.' : 'Common answers saved.');
      })
      .catch((caught: unknown) => {
        setError(applyServerErrors(caught, () => undefined) ?? 'The answers were not saved.');
      });
  };

  return (
    <SectionCard
      title="Common answers"
      source="records"
      description="Questions the clinic wants answered in its own words. Callers hear these exactly as written."
      canWrite={canWrite}
      form={{
        dirty,
        saving: save.isPending,
        error,
        submit,
        discard: () => {
          discard();
          setError(undefined);
        },
      }}
    >
      {drafts.length === 0 && (
        <p className="m-0 rounded-xl bg-surface-muted px-4 py-6 text-center text-muted text-sm">
          No answers yet. The AI receptionist will say it has to check, rather than invent one.
        </p>
      )}

      <div className="flex flex-col gap-4">
        {drafts.map((draft, index) => (
          <div
            key={`faq-${String(index)}`}
            className="flex flex-col gap-3 rounded-xl border border-border-chrome p-4"
          >
            <Field
              label={`Question ${String(index + 1)}`}
              disabled={!canWrite}
              value={draft.question}
              onChange={(event) => {
                update(index, { question: event.target.value });
              }}
            />
            <TextAreaField
              label="Answer, word for word"
              rows={2}
              disabled={!canWrite}
              value={draft.answer}
              onChange={(event) => {
                update(index, { answer: event.target.value });
              }}
            />
            <div className="flex items-center justify-between gap-3">
              <label className="flex min-h-10 items-center gap-2.5 text-default text-sm">
                <Toggle
                  checked={draft.active}
                  disabled={!canWrite}
                  onChange={(event) => {
                    update(index, { active: event.target.checked });
                  }}
                />
                In use
              </label>

              {canWrite && (
                <button
                  type="button"
                  aria-label={`Remove question ${String(index + 1)}`}
                  className="h-10 rounded-full px-3 font-semibold text-danger text-sm hover:bg-danger-surface"
                  onClick={() => {
                    setDrafts((previous) => previous.filter((_, position) => position !== index));
                  }}
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Fifty is the schema's maximum: enough for any clinic and still a bounded payload. */}
      {canWrite && drafts.length < 50 && (
        <div>
          <Button
            kind="secondary"
            onClick={() => {
              setDrafts((previous) => [...previous, { question: '', answer: '', active: true }]);
            }}
          >
            <Plus size={16} aria-hidden="true" />
            Add an answer
          </Button>
        </div>
      )}
    </SectionCard>
  );
};
