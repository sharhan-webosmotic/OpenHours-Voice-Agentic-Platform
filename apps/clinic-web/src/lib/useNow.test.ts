import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNow } from './useNow';

/** The clock behind the Live or Offline badge ticks on the minute (lib/useNow.ts). */

describe('useNow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // 17:59:40, twenty seconds before AI hours that start at 18:00.
    vi.setSystemTime(new Date('2026-12-16T17:59:40.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves to the new minute as it starts, not a minute after the page opened', () => {
    const { result } = renderHook(() => useNow());
    expect(result.current.toISOString()).toBe('2026-12-16T17:59:40.000Z');

    act(() => {
      vi.advanceTimersByTime(20_100);
    });
    expect(result.current.getUTCHours()).toBe(18);
    expect(result.current.getUTCMinutes()).toBe(0);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.getUTCMinutes()).toBe(1);
  });

  it('reads the time at once when the tab is shown again', () => {
    const { result } = renderHook(() => useNow());

    act(() => {
      vi.setSystemTime(new Date('2026-12-16T18:30:10.000Z'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current.toISOString()).toBe('2026-12-16T18:30:10.000Z');
  });
});
