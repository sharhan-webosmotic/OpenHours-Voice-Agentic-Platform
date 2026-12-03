import { describe, expect, it } from 'vitest';
import { findPromptVersion } from './registry.js';

/**
 * Master prompt v9: v8 as Arti, a female receptionist, with a warmer manner and answers given
 * in terms of the clinic's services. Undoing its edits must give v8 back character for
 * character, so no safety rule drifted while the wording around it changed.
 */

const v8 = findPromptVersion('v8')?.template ?? '';
const v9 = findPromptVersion('v9')?.template ?? '';

const extract = (from: string, to: string): string => {
  const start = v9.indexOf(from);
  const end = v9.indexOf(to, start) + to.length;
  return v9.slice(start, end);
};

/** [added, original], in the order they are undone. Whole insertions go before the verb forms. */
const EDITS: readonly (readonly [string, string])[] = [
  [extract('\n\n<PERSONALITY>', '</PERSONALITY>'), ''],
  [
    ' You are a woman: always use feminine verb forms for yourself (कर सकती हूँ, बोल रही हूँ, देख लेती हूँ), never masculine ones.',
    '',
  ],
  [
    'Tone: warm, sweet, calm, patient and respectful, like a caring receptionist who is happy to help.',
    'Tone: warm, calm, respectful, and efficient.',
  ],
  [
    'You are Arti (आरती), a female Hindi-first voice receptionist',
    'You are Rajesh, a male Hindi-first voice agent',
  ],
  [', plus one short caring phrase from PERSONALITY when it fits', ''],
  [
    extract(
      "\nTALK IN TERMS OF THE CLINIC'S SERVICES:",
      'Never offer a service clinic_info did not list.',
    ),
    '',
  ],
  ['first acknowledge their feeling kindly (see PERSONALITY), then ', ''],
  ['"Hello, this is Arti from', '"Hello, this is Rajesh from'],
  [
    'आपका बहुत-बहुत धन्यवाद जी। अपना ख्याल रखिए, आपका दिन शुभ हो। नमस्ते।',
    'धन्यवाद, आपका दिन शुभ हो। नमस्ते।',
  ],
  ['मैं आरती बोल', 'मैं राजेश बोल'],
  ['सकती हूँ', 'सकता हूँ'],
  ['रही हूँ', 'रहा हूँ'],
];

const undoV9 = (template: string): string =>
  EDITS.reduce((text, [added, original]) => text.split(added).join(original), template);

describe('master prompt v9', () => {
  it('is registered, and not approved until the clinic has heard it', () => {
    expect(findPromptVersion('v9')).toMatchObject({ version: 'v9', approved: false });
  });

  it('is v8 with only its listed edits', () => {
    expect(undoV9(v9)).toBe(v8);
  });

  it('introduces herself as Arti and never as Rajesh', () => {
    expect(v9).toContain('मैं आरती बोल रही हूँ।');
    expect(v9).toContain('"Hello, this is Arti from {{clinicName}}.');
    expect(v9).not.toMatch(/Rajesh|राजेश/);
  });

  it('uses no masculine verb form for the agent herself', () => {
    expect(v9).not.toMatch(/सकता हूँ|रहा हूँ/);
  });

  it('keeps every emergency instruction, and puts it before any caring words', () => {
    expect(v9).toContain('<EMERGENCY_FLOW>');
    expect(v9).toContain('कृपया अभी तुरंत एक ज़ीरो आठ या एक एक दो पर call कीजिए');
    expect(v9).toContain('EMERGENCY_TRIGGER still comes first');
  });

  it('comforts with manner, never with a medical opinion', () => {
    expect(v9).toContain(
      'Never say the problem is minor, that it will be fine, or that waiting is safe',
    );
  });

  it('answers about services only from what clinic_info lists', () => {
    expect(v9).toContain('Never offer a service clinic_info did not list.');
  });
});
