import { describe, expect, it } from 'vitest';
import { findPromptVersion } from './registry.js';

/**
 * Master prompt v3: v2 plus the service. Undoing its four edits must give v2 back character
 * for character, so nothing else drifted.
 */

const v2 = findPromptVersion('v2')?.template ?? '';
const v3 = findPromptVersion('v3')?.template ?? '';

const undoV3 = (template: string): string =>
  template
    .replace(/\n<SERVICE>[\s\S]*?<\/SERVICE>\n/, '')
    .replace(' (see DATES_AND_TIMES) and serviceName (see SERVICE).', ' (see DATES_AND_TIMES).')
    .replace(
      'the patient\'s name, the same serviceName as check-availability, "date" as',
      'the patient\'s name, "date" as',
    )
    .replace(
      'If it returns ok: false, the appointment is NOT booked: say the tool\'s message exactly, get what it asks for, and call book again. Never say "book हो गया" until a book call has returned ok: true.',
      "If it returns ok: false, say the tool's message and return to the pending step. Do not say it is booked.",
    );

describe('master prompt v3', () => {
  it('is registered, and not approved until the clinic has heard it', () => {
    expect(findPromptVersion('v3')).toMatchObject({ version: 'v3', approved: false });
  });

  it('is v2 with only its service edits', () => {
    expect(undoV3(v3)).toBe(v2);
  });

  it('sends a service on every availability and booking call', () => {
    expect(v3).toContain('Every check-availability and book call needs serviceName.');
    expect(v3).toContain('the same serviceName as check-availability');
    expect(v3).toContain('Never say "book हो गया" until a book call has returned ok: true.');
  });
});
