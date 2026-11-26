import { describe, expect, it } from 'vitest';
import { findPromptVersion } from './registry.js';

/**
 * Master prompt v4: v3 plus the live date, the caller's existing booking and names in
 * English. Undoing its edits must give v3 back character for character, so nothing else
 * drifted.
 */

const v3 = findPromptVersion('v3')?.template ?? '';
const v4 = findPromptVersion('v4')?.template ?? '';

const EDITS: readonly (readonly [string, string])[] = [
  [
    'TODAY AND NOW: today is @current_day, @current_date (YYYY-MM-DD), and this call started at @current_time, clinic time. Use these to understand "today", "tomorrow" or a weekday, and to answer a caller who asks the date or the time.\nEvery availability reply also names today\'s weekday, date and time. If it ever differs from the line above, trust the reply.\nNever work out the date of a booking yourself: say the weekday and date exactly as the availability reply names them ("Wednesday 25 November").',
    "You have no calendar and no clock. Never work out a date, a weekday or the current time yourself.\nTODAY AND NOW: the clinic-information tool tells you today's date and the time now. Call it once, before the first availability check, if you have not already.",
  ],
  [
    'Each free time comes as a label ("17:00") and as it is said ("5:00 PM"). Say it naturally ("शाम पाँच बजे"), and send the label as "time". No other number in a reply is a time.',
    'Speak times naturally (17:00 → "शाम पाँच बजे"), but always send the 24-hour label.',
  ],
  [
    'GREETING Say: "नमस्ते! सुधीर हार्ट केयर क्लिनिक में आपका स्वागत है, मैं राजेश बोल रहा हूँ। क्या मैं आपका शुभ नाम जान सकता हूँ?" → VISIT_TYPE when name is provided. → RESCHEDULE_OR_CANCEL instead, at any point in the call, if the caller says they already have an appointment or wants to change, move or cancel one: do not ask the visit type.',
    'GREETING Say: "नमस्ते! सुधीर हार्ट केयर क्लिनिक में आपका स्वागत है, मैं राजेश बोल रहा हूँ। क्या मैं आपका शुभ नाम जान सकता हूँ?" → VISIT_TYPE when name is provided.',
  ],
  [
    'NAMES: send every name to a tool in English letters, spelt as it sounds: "रोहित" → "Rohit". Never send a name in Devanagari.\nCOLLECT_CONTACT_DETAILS Ask (one at a time): "मरीज़ का पूरा नाम बताइए।"',
    'COLLECT_CONTACT_DETAILS Ask (one at a time): "मरीज़ का पूरा नाम बताइए।"',
  ],
  [
    'Use the number the caller is dialling from. Do not ask for a mobile number to identify them.\nFirst call lookup-patient. Say the appointment its message reads out and ask: "क्या आप इसी appointment की बात कर रहे हैं?" If it reads out more than one, ask which one. If it finds no upcoming appointment, say so and offer a new booking or a call back.\nTo cancel: once the caller confirms the appointment, call cancel with its appointmentId.\nTo move: once the caller confirms the appointment, ask for the new day, call check-availability with that day and serviceName, let them choose one of the offered times, then call reschedule with the appointmentId, "date" as data.date and "time" as the chosen label.\nIf reschedule or cancel returns ok: false, NOTHING changed: say its message, which names the times still free, and let the caller choose again. Never say "reschedule हो गया" or "cancel हो गया" until the tool has returned ok: true.\nIf the tool cannot help, say its message and offer a call back.',
    "Use the number the caller is dialling from. Do not ask for a mobile number to identify them.\nTo cancel: call cancel. To move: ask for the new date, check availability, let them choose a time, then call reschedule.\nSay the tool's message. If the tool refuses, say its message and offer a call back.",
  ],
];

const undoV4 = (template: string): string =>
  EDITS.reduce((text, [added, original]) => text.replace(added, original), template);

describe('master prompt v4', () => {
  it('is registered, and not approved until the clinic has heard it', () => {
    expect(findPromptVersion('v4')).toMatchObject({ version: 'v4', approved: false });
  });

  it('is v3 with only its listed edits', () => {
    expect(undoV4(v4)).toBe(v3);
  });

  it('knows today from the call itself, not from a tool it may never call', () => {
    expect(v4).toContain('today is @current_day, @current_date (YYYY-MM-DD)');
    expect(v4).toContain('this call started at @current_time');
  });

  it('reads an existing booking back before moving or cancelling it', () => {
    expect(v4).toContain('First call lookup-patient.');
    expect(v4).toContain('Never say "reschedule हो गया" or "cancel हो गया"');
  });

  it('sends names in English letters', () => {
    expect(v4).toContain('Never send a name in Devanagari.');
  });
});
