import { describe, expect, it } from 'vitest';
import { findPromptVersion } from './registry.js';

/**
 * Master prompt v6: v5 with the number question and the new-patient answer. Undoing its edits
 * must give v5 back character for character, so nothing else drifted.
 */

const v5 = findPromptVersion('v5')?.template ?? '';
const v6 = findPromptVersion('v6')?.template ?? '';

/** [added, original], in the order they are undone. */
const EDITS: readonly (readonly [string, string])[] = [
  [
    'If it returns ok: false, the appointment is NOT booked: say the tool\'s message exactly, get what it asks for, and call book again. If it asks whether the appointment is for someone new: if the caller says someone new, call book again with "newPatient": "yes"; if already registered, ask the patient\'s full name and call book again with that name.',
    "If it returns ok: false, the appointment is NOT booked: say the tool's message exactly, get what it asks for, and call book again.",
  ],
  [
    'COLLECT_CONTACT_DETAILS Ask: "मरीज़ का पूरा नाम बताइए।" → then ask: "क्या मैं वही number रखूँ जिससे आप call कर रहे हैं, या कोई दूसरा number देना चाहेंगे?"\nIf they keep the same number: do not ask for it, do not read any number back, and send no "phone". You cannot see the number they are calling from, so never say its digits.\nIf they give another number: take it digit by digit, read it back per IDENTIFIERS, and send it as "phone" once they confirm. → CONFIRMATION when the name is given and the number question is answered.',
    'COLLECT_CONTACT_DETAILS Ask (one at a time): "मरीज़ का पूरा नाम बताइए।" → then "और मरीज़ का mobile number बताइए।" Read the mobile number back per IDENTIFIERS before confirming. → CONFIRMATION when both are provided and confirmed.',
  ],
];

const undoV6 = (template: string): string =>
  EDITS.reduce((text, [added, original]) => text.split(added).join(original), template);

describe('master prompt v6', () => {
  it('is registered, and not approved until the clinic has heard it', () => {
    expect(findPromptVersion('v6')).toMatchObject({ version: 'v6', approved: false });
  });

  it('is v5 with only its listed edits', () => {
    expect(undoV6(v6)).toBe(v5);
  });

  it('never reads back a number the caller did not say', () => {
    expect(v6).toContain(
      'You cannot see the number they are calling from, so never say its digits.',
    );
    expect(v6).not.toContain('"और मरीज़ का mobile number बताइए।"');
  });

  it('answers the new-patient question with newPatient', () => {
    expect(v6).toContain('call book again with "newPatient": "yes"');
  });
});
