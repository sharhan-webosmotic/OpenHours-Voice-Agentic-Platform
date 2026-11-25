import { describe, expect, it } from 'vitest';
import { findPromptVersion, PROMPT_PLACEHOLDERS, renderPromptTemplate } from './registry.js';

/**
 * Master prompt v2: v1 plus explicit date and time handling.
 *
 * The guard here is that v2 changes ONLY what it says it changes. Undoing its four edits must
 * give v1 back character for character, so nothing else in the tested wording drifted.
 */

const v1 = findPromptVersion('v1')?.template ?? '';
const v2 = findPromptVersion('v2')?.template ?? '';

const DATES_BLOCK = /<DATES_AND_TIMES>[\s\S]*?<\/DATES_AND_TIMES>\n\n/;

const undoV2 = (template: string): string =>
  template
    .replace(DATES_BLOCK, '')
    .replace(
      'DATE_CAPTURE Ask: "ठीक है, आप किस दिन आना चाहेंगे?" → AVAILABILITY when a day is given.',
      'DATE_CAPTURE Ask: "ठीक है, आप किस तारीख को आना चाहेंगे?" → AVAILABILITY when a date is given.',
    )
    .replace(
      /AVAILABILITY Call check-availability with the day exactly as[^\n]*\n[^\n]*/,
      "AVAILABILITY Call check-availability with that date and the service. Say the tool's message.\nIf times are returned, offer only those times and wait for the caller to choose one. → COLLECT_CONTACT_DETAILS once they pick a time.",
    )
    .replace(
      'the patient\'s name, "date" as data.date from the availability reply and "time" as the chosen slot label.',
      "the patient's name, the chosen date and time.",
    );

const rendered = renderPromptTemplate(
  'v2',
  Object.fromEntries(
    PROMPT_PLACEHOLDERS.map((name) => [
      name,
      name === 'clinicName' ? 'Sudhir Heart Care Clinic' : `<<${name}>>`,
    ]),
  ) as Record<(typeof PROMPT_PLACEHOLDERS)[number], string>,
);

describe('master prompt v2', () => {
  it('is registered, and not approved until the clinic has heard it', () => {
    expect(findPromptVersion('v2')).toMatchObject({ version: 'v2', approved: false });
  });

  it('is v1 with only its four date and time edits', () => {
    expect(undoV2(v2)).toBe(v1);
  });

  it('tells the agent it has no calendar and to send the day as the caller said it', () => {
    expect(v2).toContain('You have no calendar and no clock.');
    expect(v2).toContain('pass the day to check-availability exactly as the caller said it');
    expect(v2).toContain('"date" exactly as data.date from the availability reply');
  });

  it('renders with no placeholder left behind', () => {
    expect(rendered).not.toMatch(/\{\{/);
  });
});
