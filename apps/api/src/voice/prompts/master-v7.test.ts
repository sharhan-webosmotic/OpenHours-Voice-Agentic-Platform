import { describe, expect, it } from 'vitest';
import { findPromptVersion } from './registry.js';

/**
 * Master prompt v7: v6 with the booking to change named by its day and time (D-025). Undoing
 * its edits must give v6 back character for character, so nothing else drifted.
 */

const v6 = findPromptVersion('v6')?.template ?? '';
const v7 = findPromptVersion('v7')?.template ?? '';

/** [added, original], in the order they are undone. */
const EDITS: readonly (readonly [string, string])[] = [
  [
    'then call reschedule with "currentDate" and "currentTime" of the confirmed appointment, and "date" and "time" of the new one as in WHAT TO SEND. Do not send an appointmentId.\nIf reschedule or cancel asks which appointment, read out the days and times it names, let the caller choose, and call it again with that one\'s "currentDate" and "currentTime".',
    'then call reschedule with "date" and "time" as in WHAT TO SEND. Do not send an appointmentId.',
  ],
  [
    'To cancel: once the caller confirms the appointment, call cancel with "currentDate" and "currentTime". Do not send an appointmentId.',
    'To cancel: once the caller confirms the appointment, call cancel. Do not send an appointmentId.',
  ],
  [
    'First call lookup_patient with the caller\'s name. Its message reads out the appointments on this number by day and time, never whose they are. If it reads out one, say its day and time and ask: "क्या आप इसी appointment की बात कर रहे हैं?" If it reads out more than one, read out their days and times and ask which one. If it finds no upcoming appointment, say so and offer a new booking or a call back.\nTHE APPOINTMENT TO CHANGE: remember the day and time of the appointment the caller confirmed. Send them to cancel and reschedule as "currentDate", the date as the message said it ("Thursday 26 November"), and "currentTime" ("11:00 AM"). They are the OLD appointment\'s day and time, never the new ones.',
    'First call lookup_patient. Say the appointment its message reads out and ask: "क्या आप इसी appointment की बात कर रहे हैं?" If it reads out more than one, ask which one. If it finds no upcoming appointment, say so and offer a new booking or a call back.',
  ],
];

const undoV7 = (template: string): string =>
  EDITS.reduce((text, [added, original]) => text.split(added).join(original), template);

describe('master prompt v7', () => {
  it('is registered, and not approved until the clinic has heard it', () => {
    expect(findPromptVersion('v7')).toMatchObject({ version: 'v7', approved: false });
  });

  it('is v6 with only its listed edits', () => {
    expect(undoV7(v7)).toBe(v6);
  });

  it('names the booking to change by its old day and time, never by an id', () => {
    expect(v7).toContain('call cancel with "currentDate" and "currentTime"');
    expect(v7).toContain("They are the OLD appointment's day and time, never the new ones.");
    expect(v7).toContain('Do not send an appointmentId.');
  });
});
