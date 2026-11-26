import { describe, expect, it } from 'vitest';
import { findPromptVersion } from './registry.js';

/**
 * Master prompt v8: v7 with the English-letters rule for names repeated in TOOLS and in the
 * book call. Undoing its edits must give v7 back character for character, so nothing else
 * drifted.
 */

const v7 = findPromptVersion('v7')?.template ?? '';
const v8 = findPromptVersion('v8')?.template ?? '';

/** [added, original], in the order they are undone. */
const EDITS: readonly (readonly [string, string])[] = [
  [
    '\nEvery name you send to a tool is in English letters, spelt as it sounds: "सुनीता शर्मा" → "Sunita Sharma". Never in Devanagari, even when the whole call is in Hindi.',
    '',
  ],
  ['the patient\'s name as "fullName" in English letters (see NAMES),', "the patient's name,"],
];

const undoV8 = (template: string): string =>
  EDITS.reduce((text, [added, original]) => text.split(added).join(original), template);

describe('master prompt v8', () => {
  it('is registered, and not approved until the clinic has heard it', () => {
    expect(findPromptVersion('v8')).toMatchObject({ version: 'v8', approved: false });
  });

  it('is v7 with only its listed edits', () => {
    expect(undoV8(v8)).toBe(v7);
  });

  it('asks for names in English letters where the book call is made, not only where they are heard', () => {
    expect(v8).toContain(
      'Call book with the caller\'s number from the system, the patient\'s name as "fullName" in English letters',
    );
    expect(v8).toContain('Never in Devanagari, even when the whole call is in Hindi.');
  });
});
