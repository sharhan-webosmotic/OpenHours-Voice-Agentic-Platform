import { describe, expect, it } from 'vitest';
import { isSameSpokenName } from './name-match.js';

describe('isSameSpokenName', () => {
  it.each([
    // The real case: one caller, one surname heard two ways (2026-11-24).
    ['Sahil Suchitra', 'Sahil Sojitra'],
    ['sahil  SOJITRA', 'Sahil Sojitra'],
    ['Priya Sharma', 'Priya Sarma'],
    ['Anil Kumar Mehta', 'Anil Mehtaa'],
  ])('reads %s as the same person as %s', (spoken, stored) => {
    expect(isSameSpokenName(spoken, stored)).toBe(true);
  });

  it.each([
    // A family on one line: same surname, different person.
    ['Rohit Sojitra', 'Sahil Sojitra'],
    // A surname that is simply a different name.
    ['Sahil Patel', 'Sahil Sojitra'],
    // One word is not enough to tell people apart by spelling.
    ['Sahil', 'Sahil Sojitra'],
    ['Rohit', 'Rohit'],
  ])('does not read %s as %s', (spoken, stored) => {
    expect(isSameSpokenName(spoken, stored)).toBe(false);
  });
});
