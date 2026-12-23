import { describe, expect, it } from 'vitest';
import { findSpeech, speechTimeline } from './speechSync';

const RATE = 8000;

/** Synthetic audio: a tone where someone speaks, near silence elsewhere. Seconds in, samples out. */
const audio = (seconds: number, speech: readonly (readonly [number, number])[]): Float32Array => {
  const samples = new Float32Array(Math.round(seconds * RATE));
  for (let index = 0; index < samples.length; index += 1) {
    const time = index / RATE;
    const speaking = speech.some(([from, to]) => time >= from && time < to);
    samples[index] = speaking ? 0.4 * Math.sin(2 * Math.PI * 220 * time) : 0.0005;
  }
  return samples;
};

describe('measuring where people speak in a recording (2026-12-23)', () => {
  it('finds each stretch of speech, and the silence between', () => {
    const speech = findSpeech(
      [
        audio(10, [
          [1, 3],
          [5, 6],
        ]),
      ],
      RATE,
    );

    expect(speech.channels).toBe(1);
    expect(speech.segments).toHaveLength(2);
    expect(speech.segments[0]?.start).toBeCloseTo(1, 1);
    expect(speech.segments[0]?.end).toBeCloseTo(3, 1);
    expect(speech.segments[1]?.start).toBeCloseTo(5, 1);
  });

  it('reads two channels with different speakers as stereo, and the same sound twice as mono', () => {
    const agent = audio(6, [[0.5, 2]]);
    const caller = audio(6, [[3, 4]]);

    expect(findSpeech([agent, caller], RATE).channels).toBe(2);
    expect(findSpeech([agent, agent], RATE).channels).toBe(1);
  });
});

describe('laying the transcript along the speaking time', () => {
  it('skips the silence: a line starts where speech starts, not where the text share would put it', () => {
    // Ten seconds of ringing, then two lines of equal length, each spoken for two seconds.
    const speech = findSpeech(
      [
        audio(20, [
          [10, 12],
          [15, 17],
        ]),
      ],
      RATE,
    );
    const timeline = speechTimeline(
      [
        { role: 'AGENT', text: 'Hello, how can I help?' },
        { role: 'CALLER', text: 'I need an appointment' },
      ],
      speech,
    );

    expect(timeline[0]?.start).toBeCloseTo(10, 0);
    expect(timeline[1]?.start).toBeCloseTo(15, 0);
  });

  it('in stereo, follows each speaker on their own channel', () => {
    const agent = audio(20, [
      [1, 3],
      [9, 11],
    ]);
    const caller = audio(20, [[4, 8]]);
    const timeline = speechTimeline(
      [
        { role: 'AGENT', text: 'Hello.' },
        { role: 'CALLER', text: 'A long reply from the caller, quite long.' },
        { role: 'AGENT', text: 'Thanks.' },
      ],
      findSpeech([agent, caller], RATE),
    );

    expect(timeline[1]?.start).toBeCloseTo(4, 0);
    expect(timeline[2]?.start).toBeGreaterThan(8);
  });

  // The real call that found the bug (2026-12-23): a click on the caller's line before the greeting.
  it('in stereo, is not fooled by a click on the caller’s side before the agent speaks', () => {
    const caller = audio(30, [
      [0.8, 0.95],
      [8, 10],
      [18, 19],
    ]);
    const agent = audio(30, [
      [1, 7],
      [11, 17],
      [20, 28],
    ]);
    const timeline = speechTimeline(
      [
        { role: 'AGENT', text: 'Namaste, this is the clinic assistant. How can I help you today?' },
        { role: 'CALLER', text: 'I want an appointment.' },
        {
          role: 'AGENT',
          text: 'Of course. Is the appointment for you or for someone else, please?',
        },
        { role: 'CALLER', text: 'For me.' },
        {
          role: 'AGENT',
          text: 'Thank you. The consultation fee is six thousand rupees, with an advance.',
        },
      ],
      findSpeech([caller, agent], RATE),
    );

    expect(timeline.map((span) => Math.round(span.start))).toEqual([1, 8, 11, 18, 20]);
  });

  it('in stereo, passes over a "hmm" nobody transcribed, in the middle of the agent speaking', () => {
    // The caller murmurs at 8 s while the agent talks from 6 to 11: not a line of the transcript.
    const caller = audio(16, [
      [4, 5],
      [8, 8.6],
      [12, 13],
    ]);
    const agent = audio(16, [
      [1, 3],
      [6, 7.9],
      [8.7, 11],
    ]);
    const timeline = speechTimeline(
      [
        { role: 'AGENT', text: 'Hello there.' },
        { role: 'CALLER', text: 'Hi, I would like to book.' },
        { role: 'AGENT', text: 'First half of a long answer.' },
        { role: 'AGENT', text: 'Second half of the same long answer.' },
        { role: 'CALLER', text: 'Thanks.' },
      ],
      findSpeech([caller, agent], RATE),
    );

    expect(timeline.map((span) => Math.round(span.start))).toEqual([1, 4, 6, 9, 12]);
  });

  // A real call (2026-12-23): the caller's "hello" was too short to be a block of its own.
  it('in stereo, keeps the greeting first when a quick "hello" leaves the agent one long block', () => {
    const caller = audio(30, [
      [5, 5.3],
      [16, 19],
    ]);
    const agent = audio(30, [
      [1, 4.8],
      [5.5, 15],
      [20, 26],
    ]);
    const timeline = speechTimeline(
      [
        { role: 'AGENT', text: 'Namaste, welcome to the heart care clinic of Doctor Sudhir.' },
        { role: 'CALLER', text: 'Hello.' },
        {
          role: 'AGENT',
          text: 'I am the clinic assistant. This call is recorded. How can I help you?',
        },
        { role: 'CALLER', text: 'I want to meet the doctor.' },
        { role: 'AGENT', text: 'Of course. Is this your first visit?' },
      ],
      findSpeech([caller, agent], RATE),
    );
    const starts = timeline.map((span) => span.start);

    expect(Math.round(starts[0] ?? -1)).toBe(1);
    expect(starts[1]).toBeGreaterThan(3);
    expect(starts[2]).toBeGreaterThan(starts[1] ?? 0);
    expect(starts[2]).toBeLessThan(16);
    expect(Math.round(starts[3] ?? 0)).toBe(16);
    expect(Math.round(starts[4] ?? 0)).toBe(20);
  });

  it('gives nothing for a recording with no speech, so the estimate is used', () => {
    expect(
      speechTimeline([{ role: 'AGENT', text: 'Hi' }], findSpeech([audio(5, [])], RATE)),
    ).toEqual([]);
  });
});
