import { agentProfileSchema, type AgentProfileInput } from '@clinicai/shared';
import type { ClinicDetailView } from '@clinicai/api-client';
import { TextAreaField } from '../../../components/ui/Input';
import { clinicsApi } from '../../../lib/clinicsApi';
import { useDraft } from '../useDraft';
import { useSaveSection } from '../useClinics';
import { CallPreview } from './CallPreview';
import { Chip } from './Chip';
import { LANGUAGES } from './languages';
import { answersOf } from './sampleCall';
import { StepCard, type StepProps } from './StepCard';
import { useStepSave } from './useStepSave';
import { WithPreview } from './WithPreview';

type Words = {
  readonly greeting: string;
  readonly languages: readonly string[];
  readonly fullyBookedResponse: string;
  readonly escalationRules: string;
};

/** What a clinic has, with the usual wording where it has nothing yet. */
const wordsFor = ({ organisation, agentProfile }: ClinicDetailView): Words => ({
  greeting:
    agentProfile?.greeting ??
    `Namaste, thank you for calling ${organisation.name}. How can I help you?`,
  languages: agentProfile?.languages ?? [],
  fullyBookedResponse:
    agentProfile?.fullyBookedResponse ??
    'There is no free time on that day. Would you like the next free day?',
  escalationRules:
    agentProfile?.escalationRules ??
    'When the caller asks for a person, is upset, or asks about a test result or treatment.',
});

const MORE: readonly {
  readonly key: 'fullyBookedResponse' | 'escalationRules';
  readonly label: string;
}[] = [
  { key: 'fullyBookedResponse', label: 'When no time is free, it says' },
  { key: 'escalationRules', label: 'It passes the call to a person' },
];

/**
 * What callers hear. The usual wording is already there, so most clinics need only the languages.
 *
 * SUGGESTED WORDING IS NOT AN ANSWER UNTIL SOMEBODY SAVES IT, so the page says that it is a
 * suggestion and the step stays open until then.
 */
export const GreetingStep = ({ clinic, flow }: StepProps) => {
  const { draft, dirty, setDraft } = useDraft(() => wordsFor(clinic));
  const section = useSaveSection<AgentProfileInput>(
    clinic.organisation.id,
    clinicsApi.saveAgentProfile,
  );
  const { saving, error, save } = useStepSave(flow);

  const onSave = (): Promise<void> =>
    save(async () => {
      if (flow.done && !dirty) {
        return undefined;
      }
      if (draft.languages.length === 0) {
        return 'Choose at least one language.';
      }
      const input = agentProfileSchema.safeParse({
        // Asked on the full page only, so kept as they are.
        tone: clinic.agentProfile?.tone ?? null,
        neverPromise: clinic.agentProfile?.neverPromise ?? [],
        ...draft,
      });
      if (!input.success) {
        return 'One of the texts is too long. Shorten it and try again.';
      }
      await section.mutateAsync(input.data);
      return undefined;
    });

  return (
    <WithPreview
      preview={<CallPreview answers={{ ...answersOf(clinic), greeting: draft.greeting }} />}
    >
      <StepCard
        title="What do callers hear?"
        help={
          flow.done
            ? 'The words this clinic uses. Change what no longer fits.'
            : 'We filled in the usual wording. Choose the languages, and change anything that does not fit.'
        }
        flow={flow}
        unsaved={dirty || !flow.done}
        guard={dirty}
        saving={saving}
        error={error}
        onSave={onSave}
      >
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className="mb-3 p-0 font-semibold text-default text-sm">
            Languages callers speak
          </legend>
          <div className="flex flex-wrap gap-2">
            {LANGUAGES.map(({ tag, name }) => {
              const on = draft.languages.includes(tag);
              return (
                <Chip
                  key={tag}
                  pressed={on}
                  onClick={() => {
                    setDraft((previous) => ({
                      ...previous,
                      languages: on
                        ? previous.languages.filter((other) => other !== tag)
                        : [...previous.languages, tag],
                    }));
                  }}
                >
                  {name}
                </Chip>
              );
            })}
          </div>
        </fieldset>
        <TextAreaField
          label="It answers with"
          rows={2}
          value={draft.greeting}
          onChange={(event) => {
            const greeting = event.target.value;
            setDraft((previous) => ({ ...previous, greeting }));
          }}
        />
        {MORE.map(({ key, label }) => (
          <TextAreaField
            key={key}
            label={label}
            rows={2}
            value={draft[key]}
            onChange={(event) => {
              const { value } = event.target;
              setDraft((previous) => ({ ...previous, [key]: value }));
            }}
          />
        ))}
      </StepCard>
    </WithPreview>
  );
};
