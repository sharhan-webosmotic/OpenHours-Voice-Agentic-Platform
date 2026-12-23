import { describe, expect, it } from 'vitest';
import { turnAt, turnTimeline } from './transcriptSync';

describe('where each transcript line falls in the recording (estimated, 2026-12-23)', () => {
  it('covers the whole recording in order, a longer line taking longer', () => {
    const timeline = turnTimeline(
      ['Hello.', 'I would like an appointment on Tuesday morning.'],
      60,
    );

    expect(timeline[0]?.start).toBe(0);
    expect(timeline.at(-1)?.end).toBeCloseTo(60);
    expect(timeline[0]?.end).toBe(timeline[1]?.start);
    const first = (timeline[0]?.end ?? 0) - (timeline[0]?.start ?? 0);
    const second = (timeline[1]?.end ?? 0) - (timeline[1]?.start ?? 0);
    expect(second).toBeGreaterThan(first);
  });

  it('finds the line for a moment, and keeps the last line at the very end', () => {
    const timeline = turnTimeline(['One line.', 'Another line.', 'A third.'], 30);

    expect(turnAt(timeline, 0)).toBe(0);
    expect(turnAt(timeline, 15)).toBe(1);
    expect(turnAt(timeline, 30)).toBe(2);
    expect(turnAt(timeline, 999)).toBe(2);
  });

  it('has nothing to say before the recording’s length is known', () => {
    expect(turnTimeline(['Hello.'], Number.NaN)).toEqual([]);
    expect(turnTimeline([], 60)).toEqual([]);
    expect(turnAt([], 5)).toBeUndefined();
  });
});
