import { vi } from 'vitest';

/**
 * A clipboard the tests can read back. jsdom has none, and the console treats a missing one as
 * a failed copy, so each test that copies installs this first.
 */
export const installClipboard = () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return writeText;
};
