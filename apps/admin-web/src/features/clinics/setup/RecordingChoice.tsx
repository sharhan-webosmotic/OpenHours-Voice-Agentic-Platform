import type { RecordingConsentMode } from '@clinicai/shared';
import { Field } from '../../../components/ui/Field';
import { TextAreaField } from '../../../components/ui/Input';
import { cn } from '../../../components/ui/cn';

export type RecordingDraft = {
  readonly mode: RecordingConsentMode | null;
  readonly notice: string;
  readonly agreed: boolean;
  readonly agreedBy: string;
};

const MODES: readonly {
  readonly value: RecordingConsentMode;
  readonly title: string;
  readonly meaning: string;
}[] = [
  { value: 'NOT_RECORDED', title: 'No recording', meaning: 'Nothing is kept as sound.' },
  { value: 'ANNOUNCEMENT', title: 'Tell the caller', meaning: 'A notice plays, then it records.' },
  { value: 'EXPLICIT_OPT_IN', title: 'Ask the caller', meaning: 'It records only after a yes.' },
];

/**
 * Whether calls are recorded, and who at the clinic said so.
 *
 * NOTHING IS CHOSEN FOR THEM. This is a legal position the clinic takes, so it is the one part of
 * the setup with no suggested answer, and agreeing to it has a person's name on it.
 */
export const RecordingChoice = ({
  draft,
  onChange,
}: {
  readonly draft: RecordingDraft;
  readonly onChange: (next: Partial<RecordingDraft>) => void;
}) => (
  <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
    <legend className="mb-3 p-0 font-semibold text-default text-sm">Are calls recorded?</legend>
    <div className="grid gap-3 sm:grid-cols-3">
      {MODES.map(({ value, title, meaning }) => (
        <label
          key={value}
          className={cn(
            'flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors',
            draft.mode === value
              ? 'border-accent bg-accent-surface-soft'
              : 'border-border-chrome hover:border-border-strong',
          )}
        >
          <input
            type="radio"
            name="recording"
            className="mt-0.5 size-4 shrink-0 accent-accent"
            checked={draft.mode === value}
            onChange={() => {
              onChange({ mode: value });
            }}
          />
          <span className="flex flex-col gap-0.5">
            <span className="font-semibold text-default text-sm">{title}</span>
            <span className="text-muted text-xs">{meaning}</span>
          </span>
        </label>
      ))}
    </div>
    {draft.mode !== null && draft.mode !== 'NOT_RECORDED' && (
      <TextAreaField
        label="The notice, word for word"
        rows={2}
        value={draft.notice}
        onChange={(event) => {
          onChange({ notice: event.target.value });
        }}
      />
    )}
    {draft.mode !== null && (
      <div className="grid items-end gap-4 sm:grid-cols-2">
        <Field
          label="Who at the clinic agreed to this?"
          maxLength={200}
          value={draft.agreedBy}
          onChange={(event) => {
            onChange({ agreedBy: event.target.value });
          }}
        />
        <label className="flex min-h-10 items-center gap-2.5 text-default text-sm">
          <input
            type="checkbox"
            className="size-4 accent-accent"
            checked={draft.agreed}
            onChange={(event) => {
              onChange({ agreed: event.target.checked });
            }}
          />
          They have agreed to it
        </label>
      </div>
    )}
  </fieldset>
);
