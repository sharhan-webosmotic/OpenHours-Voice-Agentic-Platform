import { Mars, Venus } from 'lucide-react';
import type { PatientSex } from '@clinicai/shared';
import { cn } from './cn';

/**
 * A patient's recorded sex as a small glyph with its word for assistive technology.
 *
 * NEVER COLOUR ALONE: the two glyphs differ in shape (the Mars arrow, the Venus cross) and
 * carry a label, so the tint is only a second cue. Nothing renders for an unrecorded sex,
 * which is not the same as either value and must not look like one.
 */
const LABELS: Record<PatientSex, string> = { MALE: 'Male', FEMALE: 'Female' };

export const SexIcon = ({
  sex,
  withLabel = false,
  className,
}: {
  readonly sex: PatientSex | null;
  readonly withLabel?: boolean | undefined;
  readonly className?: string | undefined;
}) => {
  if (sex === null) {
    return null;
  }

  const Glyph = sex === 'MALE' ? Mars : Venus;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 font-medium text-xs',
        sex === 'MALE' ? 'text-male' : 'text-female',
        className,
      )}
      {...(withLabel ? {} : { role: 'img', 'aria-label': LABELS[sex], title: LABELS[sex] })}
    >
      <Glyph size={14} strokeWidth={2.25} aria-hidden="true" />
      {withLabel && <span>{LABELS[sex]}</span>}
    </span>
  );
};
