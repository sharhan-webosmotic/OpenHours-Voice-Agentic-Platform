import {
  AGENT_TONES,
  SUGGESTED_AGENT_LANGUAGES,
  agentProfileSchema,
  type AgentProfileInput,
} from '@clinicai/shared';
import type { ClinicDetailView } from '@clinicai/api-client';
import { Controller } from 'react-hook-form';
import { z } from 'zod';
import { SelectField, TextAreaField } from '../../../components/ui/Input';
import { clinicsApi } from '../../../lib/clinicsApi';
import { SectionCard } from '../SectionCard';
import { useSaveSection } from '../useClinics';
import { useSectionForm } from '../useSectionForm';

/**
 * How the agent behaves: its words, its languages, and its refusals.
 *
 * THE NEVER-PROMISE LIST IS THE CLINICALLY IMPORTANT FIELD on this page. The agent never
 * diagnoses or prescribes whatever is in it, because that is a platform rule rather than a
 * clinic preference (root CLAUDE.md rule 9). This is where a clinic adds its own refusals on
 * top, and each line renders as a separate instruction in the prompt, which is why the field
 * is one item per line rather than a paragraph: a paragraph becomes one long sentence the
 * model weighs as a whole.
 *
 * LANGUAGES AND THE NEVER-PROMISE LIST ARE TEXTAREAS PARSED INTO ARRAYS, one per line. A tag
 * editor would be nicer and is not worth building for a pilot where a clinic names two
 * languages once. The schema validates each line, so a mistyped tag is named rather than
 * silently stored.
 *
 * THE FIELDS HOLD TEXT, AND THE LISTS ARE MADE ONLY ON SAVE (2026-12-02). The form used to
 * hold the arrays themselves. The form library then wrote a saved list into its text box
 * joined with commas, so `hi-IN` and `en-IN` came back as the one line `hi-IN,en-IN`, and
 * the next save failed on it as a single language with no message anywhere on the page.
 */

type AgentProfileFormValues = Omit<AgentProfileInput, 'languages' | 'neverPromise'> & {
  readonly languages: string;
  readonly neverPromise: string;
};

const linesToArray = (value: unknown): readonly string[] =>
  typeof value === 'string'
    ? value
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
    : [];

const arrayToLines = (value: readonly string[]): string => value.join('\n');

/** The shared schema, after turning each list's lines into the list it is sent as. */
const agentProfileFormSchema = z.preprocess(
  (raw) =>
    typeof raw === 'object' && raw !== null
      ? {
          ...raw,
          languages: linesToArray((raw as Record<string, unknown>)['languages']),
          neverPromise: linesToArray((raw as Record<string, unknown>)['neverPromise']),
        }
      : raw,
  agentProfileSchema,
);

const toForm = (saved: AgentProfileInput): AgentProfileFormValues => ({
  ...saved,
  languages: arrayToLines(saved.languages),
  neverPromise: arrayToLines(saved.neverPromise),
});

export const AgentProfileSection = ({
  clinic,
  canWrite,
  missing,
}: {
  readonly clinic: ClinicDetailView;
  readonly canWrite: boolean;
  readonly missing: readonly string[];
}) => {
  const save = useSaveSection<AgentProfileInput>(
    clinic.organisation.id,
    clinicsApi.saveAgentProfile,
  );

  const { form, section } = useSectionForm<AgentProfileInput, AgentProfileFormValues>({
    schema: agentProfileFormSchema,
    defaultValues: {
      greeting: clinic.agentProfile?.greeting ?? '',
      languages: arrayToLines(clinic.agentProfile?.languages ?? []),
      tone: clinic.agentProfile?.tone ?? null,
      fullyBookedResponse: clinic.agentProfile?.fullyBookedResponse ?? '',
      escalationRules: clinic.agentProfile?.escalationRules ?? '',
      neverPromise: arrayToLines(clinic.agentProfile?.neverPromise ?? []),
    } as never,
    save: (input) => save.mutateAsync(input),
    successMessage: 'Greeting and tone saved.',
    toForm,
  });

  const { register, formState } = form;
  /**
   * A list's complaint is about one of its lines, keyed `languages.0` and so on, so it is
   * looked for under the list's own name too. Missing it is what made a bad line look like a
   * Save button that did nothing.
   */
  const fieldError = (name: keyof AgentProfileFormValues): string | undefined => {
    const errors = formState.errors as Record<string, { message?: string } | undefined>;
    const own = errors[name]?.message;
    if (own !== undefined) {
      return own;
    }
    const line = Object.entries(errors).find(([key]) => key.startsWith(`${name}.`));
    return line === undefined
      ? undefined
      : `Line ${Number(line[0].split('.')[1]) + 1}: ${line[1]?.message ?? 'is not valid'}`;
  };

  return (
    <SectionCard
      title="Greeting and tone"
      source="records"
      description="What the AI receptionist says, in which languages, and what it must never promise. These words are read out to patients exactly as written."
      missing={missing}
      canWrite={canWrite}
      form={section}
    >
      <TextAreaField
        label="Greeting"
        hint="The first thing a caller hears."
        rows={2}
        disabled={!canWrite}
        error={fieldError('greeting')}
        {...register('greeting' as never)}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <TextAreaField
          label="Languages"
          hint={`One tag per line, such as ${SUGGESTED_AGENT_LANGUAGES.slice(0, 2).join(' and ')}. Which codes Sarvam accepts is confirmed during the manual setup.`}
          rows={3}
          disabled={!canWrite}
          error={fieldError('languages')}
          {...register('languages')}
        />

        <Controller
          control={form.control}
          name="tone"
          render={({ field }) => (
            <SelectField
              label="Tone"
              placeholder="Not decided"
              disabled={!canWrite}
              error={fieldError('tone')}
              options={AGENT_TONES.map((tone) => ({
                value: tone,
                label: tone.charAt(0) + tone.slice(1).toLowerCase(),
              }))}
              value={field.value ?? ''}
              onChange={(value) => {
                field.onChange(value === '' ? null : value);
              }}
            />
          )}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <TextAreaField
          label="When nothing is available"
          hint="What the agent says when there is no slot to offer. It must not guess at availability."
          rows={3}
          disabled={!canWrite}
          error={fieldError('fullyBookedResponse')}
          {...register('fullyBookedResponse' as never)}
        />

        <TextAreaField
          label="When to hand the call to a person"
          hint="In the clinic's own words."
          rows={3}
          disabled={!canWrite}
          error={fieldError('escalationRules')}
          {...register('escalationRules' as never)}
        />
      </div>

      <TextAreaField
        label="What the agent must never say or promise"
        hint="One rule per line. Each becomes a separate instruction. The agent never diagnoses or prescribes regardless of what is here; this is for the clinic's own refusals."
        rows={3}
        disabled={!canWrite}
        error={fieldError('neverPromise')}
        {...register('neverPromise')}
      />
    </SectionCard>
  );
};
