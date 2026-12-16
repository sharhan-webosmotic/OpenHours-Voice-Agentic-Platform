import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LIVE_MS, useLive } from './live';

/** Screens re-read shared data while the tab is visible, focused or not (lib/live.ts). */

const setVisibility = (state: DocumentVisibilityState): void => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('useLive', () => {
  afterEach(() => {
    setVisibility('visible');
  });

  it('re-reads while the tab is visible, even when the window is not focused', () => {
    const { result } = renderHook(() => useLive());
    window.dispatchEvent(new Event('blur'));
    expect(result.current.pollingInterval).toBe(LIVE_MS);
  });

  it('stops while the tab is hidden and starts again when it is shown', () => {
    const { result } = renderHook(() => useLive());

    act(() => {
      setVisibility('hidden');
    });
    expect(result.current.pollingInterval).toBe(0);

    act(() => {
      setVisibility('visible');
    });
    expect(result.current.pollingInterval).toBe(LIVE_MS);
  });
});
