import { describe, expect, it } from 'vitest';
import { shownAgent } from './voiceAgentState';

/**
 * Live or Offline from the clinic's own clock (2026-12-16). Wednesday 16 December 2026 in
 * Kolkata, with AI hours on weekdays from 14:00 to 16:00.
 */
const ZONE = 'Asia/Kolkata';
const LIVE = { state: 'LIVE', missing: [] } as const;
const WEEKDAYS_2_TO_4 = [{ daysMask: 31, startMinute: 14 * 60, endMinute: 16 * 60 }];
const at = (time: string) => new Date(`2026-12-16T${time}:00+05:30`);

describe('shownAgent', () => {
  it('is live inside the AI hours', () => {
    const agent = shownAgent(LIVE, WEEKDAYS_2_TO_4, at('15:00'), ZONE);
    expect(agent.state).toBe('LIVE');
    expect(agent.label).toBe('Live');
    expect(agent.kind).toBe('success');
  });

  it('is offline outside the AI hours and says when it answers', () => {
    const agent = shownAgent(LIVE, WEEKDAYS_2_TO_4, at('16:00'), ZONE);
    expect(agent.state).toBe('OFFLINE');
    expect(agent.label).toBe('Offline');
    expect(agent.sentence).toMatch(/only during the AI hours/);
  });

  it('is offline when no phone forwards calls, and says so', () => {
    const agent = shownAgent(LIVE, [], at('15:00'), ZONE);
    expect(agent.state).toBe('OFFLINE');
    expect(agent.sentence).toMatch(/No AI hours are set/);
  });

  it('keeps the set-up states as they are, whatever the time', () => {
    const partly = shownAgent(
      { state: 'PARTLY_CONFIGURED', missing: ['TOOL_SECRET'] },
      WEEKDAYS_2_TO_4,
      at('15:00'),
      ZONE,
    );
    expect(partly.state).toBe('PARTLY_CONFIGURED');
    expect(partly.sentence).toMatch(/still needs the tool secret/);

    const none = shownAgent({ state: 'NOT_CONFIGURED', missing: [] }, [], at('15:00'), ZONE);
    expect(none.label).toBe('Not configured');
  });
});
