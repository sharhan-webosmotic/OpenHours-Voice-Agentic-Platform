import { describe, expect, it } from 'vitest';
import { findPromptVersion } from './registry.js';

/**
 * Master prompt v5: v4 with Sarvam's tool names and only the fields the model is given.
 * Undoing its edits must give v4 back character for character, so nothing else drifted.
 */

const v4 = findPromptVersion('v4')?.template ?? '';
const v5 = findPromptVersion('v5')?.template ?? '';

/** [added, original], in the order they are undone: every occurrence is reverted. */
const EDITS: readonly (readonly [string, string])[] = [
  [
    'call reschedule with "date" and "time" as in WHAT TO SEND. Do not send an appointmentId.',
    'call reschedule with the appointmentId, "date" as data.date and "time" as the chosen label.',
  ],
  ['call cancel. Do not send an appointmentId.', 'call cancel with its appointmentId.'],
  [
    '"date" and "time" as in WHAT TO SEND (see DATES_AND_TIMES).',
    '"date" as data.date from the availability reply and "time" as the chosen slot label.',
  ],
  [
    '→ COLLECT_CONTACT_DETAILS once they pick a time inside the free times the message lists.',
    '→ COLLECT_CONTACT_DETAILS once they pick a time that is one of the data.slots labels.',
  ],
  [
    'WHAT TO SEND TO book OR reschedule: "date" as the same day you sent to check_availability ("tomorrow", "monday", "30 November"), and "time" as the time the caller chose from the times offered ("10:30 AM"). If the caller\'s time is not inside the free times, offer the nearest free times instead.',
    'WHAT TO SEND TO book OR reschedule: "date" exactly as data.date from the availability reply (YYYY-MM-DD), and "time" exactly as one of the data.slots labels (HH:MM, 24-hour). If the caller\'s time is not a label, offer the nearest labels instead.',
  ],
  [
    'The message says each time as it is spoken ("5:00 PM"). Say it naturally ("शाम पाँच बजे"), and send it to book or reschedule as written ("5:00 PM").',
    'Each free time comes as a label ("17:00") and as it is said ("5:00 PM"). Say it naturally ("शाम पाँच बजे"), and send the label as "time". No other number in a reply is a time.',
  ],
  [
    '<TOOLS>\nYour tools are named exactly: clinic_info, lookup_patient, check_availability, book, reschedule, cancel. Call them only by these names.\nEvery tool answers with ok and a message. The message is everything the tool tells you: say it, and use only what it says.\n</TOOLS>\n\n<DATES_AND_TIMES>\n',
    '<DATES_AND_TIMES>\n',
  ],
  ['First call lookup_patient.', 'First call lookup-patient.'],
  ['If the lookup_patient tool says', 'If the lookup tool says'],
  ['clinic_info tool', 'clinic-information tool'],
  ['check_availability', 'check-availability'],
];

const undoV5 = (template: string): string =>
  EDITS.reduce((text, [added, original]) => text.split(added).join(original), template);

describe('master prompt v5', () => {
  it('is registered, and not approved until the clinic has heard it', () => {
    expect(findPromptVersion('v5')).toMatchObject({ version: 'v5', approved: false });
  });

  it('is v4 with only its listed edits', () => {
    expect(undoV5(v5)).toBe(v4);
  });

  it('names every tool exactly as Sarvam does, and never by our URL paths', () => {
    expect(v5).toContain(
      'Your tools are named exactly: clinic_info, lookup_patient, check_availability, book, reschedule, cancel.',
    );
    expect(v5).not.toMatch(/lookup-patient|check-availability|clinic-information|clinic-info/);
  });

  it('asks for nothing the model is not given', () => {
    expect(v5).not.toContain('data.date');
    expect(v5).not.toContain('data.slots');
    expect(v5).not.toContain('with its appointmentId');
  });
});
