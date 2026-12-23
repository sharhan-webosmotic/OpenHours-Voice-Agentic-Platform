import type { TurnSpan } from './transcriptSync';

/**
 * Where people actually speak in a call's recording, measured from the audio (2026-12-23).
 *
 * WHY: Sarvam's transcript has no times, and sharing the recording's length out by text ran
 * ahead of the voice, because a call is full of silence the text does not show: the ring, the
 * agent's pause before each reply, a caller thinking. Here the audio is measured in 20 ms slices,
 * the quiet ones are silence, and the transcript is laid along the SPEAKING time only, so a pause
 * no longer moves the highlight on, and each line is placed at the start of a stretch of speech,
 * because a new line begins after a pause.
 *
 * STEREO, when the agent and the caller are on separate channels, is read per speaker: the
 * agent's lines follow the agent's channel and the caller's the caller's. A two-channel file whose
 * channels are the same sound is treated as mono.
 *
 * Everything here runs in the browser on audio the user is already playing. Nothing is sent.
 */

export type SpeechSegment = {
  readonly start: number;
  readonly end: number;
  /** Which channel spoke: always 0 for a mono recording. */
  readonly channel: number;
};

export type SpeechMap = {
  /** 1, or 2 when the channels carry different speakers. */
  readonly channels: number;
  readonly duration: number;
  readonly segments: readonly SpeechSegment[];
};

const FRAME_SECONDS = 0.02;
/** A gap shorter than this inside one speaker's speech is a breath, not a pause. */
const BRIDGE_SECONDS = 0.25;
/** Speech shorter than this is a click or a cough. */
const SHORTEST_SPEECH_SECONDS = 0.12;

/** The loudness of each 20 ms slice of one channel. */
const frameLoudness = (samples: Float32Array, frame: number): Float64Array => {
  const frames = Math.floor(samples.length / frame);
  const loudness = new Float64Array(frames);
  for (let index = 0; index < frames; index += 1) {
    let sum = 0;
    for (let offset = index * frame; offset < (index + 1) * frame; offset += 1) {
      const value = samples[offset] ?? 0;
      sum += value * value;
    }
    loudness[index] = Math.sqrt(sum / frame);
  }
  return loudness;
};

/**
 * Above this a slice is speech: a tenth of the way from the quiet floor to the loud peaks. Low,
 * because words begin softly, and a higher line marked each line's start after it was spoken.
 */
const speechThreshold = (loudness: Float64Array): number | undefined => {
  const sorted = Float64Array.from(loudness).sort();
  const at = (share: number): number => sorted[Math.floor(share * (sorted.length - 1))] ?? 0;
  const floor = at(0.2);
  const peak = at(0.95);
  // A channel that never rises clearly above its floor carries no speech at all.
  return peak > floor * 2 && peak > 0.005 ? floor + (peak - floor) * 0.1 : undefined;
};

/** Whether two channels are the same sound, as a mono call saved as stereo is. */
const sameSound = (left: Float32Array, right: Float32Array): boolean => {
  let difference = 0;
  let total = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    difference += Math.abs(a - b);
    total += Math.abs(a) + Math.abs(b);
  }
  return total === 0 || difference / total < 0.1;
};

/** Where speech is, per speaking channel, from decoded audio. */
export const findSpeech = (channels: readonly Float32Array[], sampleRate: number): SpeechMap => {
  const first = channels[0];
  const duration = first === undefined || sampleRate <= 0 ? 0 : first.length / sampleRate;
  if (first === undefined || duration === 0) {
    return { channels: 1, duration, segments: [] };
  }

  const second = channels[1];
  const split = second !== undefined && !sameSound(first, second);
  const used = split ? [first, second] : [first];

  const frame = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
  const loudness = used.map((samples) => frameLoudness(samples, frame));
  const thresholds = loudness.map(speechThreshold);
  const frames = Math.min(...loudness.map((values) => values.length));

  /** Who speaks in each slice: the loudest channel above its own threshold, or -1. */
  const speaker = new Int8Array(frames).fill(-1);
  for (let index = 0; index < frames; index += 1) {
    let best = -1;
    let bestLevel = 0;
    loudness.forEach((values, channel) => {
      const level = values[index] ?? 0;
      const threshold = thresholds[channel];
      if (threshold !== undefined && level > threshold && level > bestLevel) {
        best = channel;
        bestLevel = level;
      }
    });
    speaker[index] = best;
  }

  const segments: SpeechSegment[] = [];
  let open: { start: number; end: number; channel: number } | undefined;
  for (let index = 0; index <= frames; index += 1) {
    const who = index < frames ? (speaker[index] ?? -1) : -1;
    const time = index * FRAME_SECONDS;
    if (open !== undefined && (who !== open.channel || index === frames)) {
      open.end = time;
      const last = segments.at(-1);
      if (
        last !== undefined &&
        last.channel === open.channel &&
        open.start - last.end < BRIDGE_SECONDS
      ) {
        segments[segments.length - 1] = { ...last, end: open.end };
      } else {
        segments.push(open);
      }
      open = undefined;
    }
    if (open === undefined && who !== -1) {
      open = { start: time, end: time, channel: who };
    }
  }

  return {
    channels: split ? 2 : 1,
    duration,
    segments: segments.filter((segment) => segment.end - segment.start >= SHORTEST_SPEECH_SECONDS),
  };
};

/** The recording time at which a stream's speaking time reaches `spoken` seconds. */
const wallTimeAt = (segments: readonly SpeechSegment[], spoken: number): number => {
  let remaining = spoken;
  for (const segment of segments) {
    const length = segment.end - segment.start;
    if (remaining <= length) {
      return segment.start + remaining;
    }
    remaining -= length;
  }
  return segments.at(-1)?.end ?? 0;
};

/** How much speaking a line is: its words, and a little for the shortest "yes" and "no". */
const lineWeight = (text: string): number => text.trim().length + 4;

/**
 * Each line's place in the recording, laid along the speaking time of the stream it belongs to:
 * the whole recording for mono, or its speaker's channel for stereo. Empty when the recording has
 * no measurable speech, which sends the caller back to the length-based estimate.
 */
export const speechTimeline = (
  turns: readonly { readonly role: string; readonly text: string }[],
  speech: SpeechMap,
): readonly TurnSpan[] => {
  if (speech.segments.length === 0 || turns.length === 0) {
    return [];
  }

  /**
   * In stereo, the channel heard first is the speaker of the first line, which is almost always
   * the agent's greeting. A line from neither side follows the whole recording.
   */
  const firstChannel = speech.segments[0]?.channel ?? 0;
  const firstRole = turns[0]?.role;
  const channelOf = (role: string): number | undefined => {
    if (speech.channels < 2 || (role !== 'AGENT' && role !== 'CALLER')) {
      return undefined;
    }
    return role === firstRole ? firstChannel : 1 - firstChannel;
  };

  const streams = new Map<number | undefined, number[]>();
  turns.forEach((turn, index) => {
    const key = channelOf(turn.role);
    streams.set(key, [...(streams.get(key) ?? []), index]);
  });

  const starts = new Array<number>(turns.length).fill(0);
  for (const [channel, members] of streams) {
    const segments =
      channel === undefined
        ? speech.segments
        : speech.segments.filter((segment) => segment.channel === channel);
    if (segments.length === 0) {
      return [];
    }
    const spoken = segments.reduce((sum, segment) => sum + segment.end - segment.start, 0);
    const weights = members.map((index) => lineWeight(turns[index]?.text ?? ''));
    const total = weights.reduce((sum, weight) => sum + weight, 0);

    /** Where each stretch of speech starts on the speaking clock. */
    const clockAtSegment: number[] = [];
    segments.reduce((sum, segment) => {
      clockAtSegment.push(sum);
      return sum + segment.end - segment.start;
    }, 0);

    /**
     * A NEW LINE BEGINS AFTER A PAUSE, so each line starts at the start of a stretch of speech:
     * the one nearest its share of the speaking time, after the previous line's, and leaving a
     * stretch for every line still to come while there are enough. With fewer stretches than
     * lines, the rest fall at their share within the speech.
     */
    let before = 0;
    let previous = -1;
    members.forEach((turnIndex, position) => {
      const ideal = (before / total) * spoken;
      before += weights[position] ?? 0;
      const last =
        segments.length >= members.length
          ? segments.length - (members.length - position)
          : segments.length - 1;
      let chosen = -1;
      for (let candidate = previous + 1; candidate <= last; candidate += 1) {
        const distance = Math.abs((clockAtSegment[candidate] ?? 0) - ideal);
        const best = chosen === -1 ? Infinity : Math.abs((clockAtSegment[chosen] ?? 0) - ideal);
        if (distance < best) {
          chosen = candidate;
        }
      }
      if (chosen === -1) {
        starts[turnIndex] = wallTimeAt(segments, ideal);
      } else {
        starts[turnIndex] = segments[chosen]?.start ?? 0;
        previous = chosen;
      }
    });
  }

  // Lines are read in order, so a start never comes before the one above it.
  for (let index = 1; index < starts.length; index += 1) {
    starts[index] = Math.max(starts[index] ?? 0, starts[index - 1] ?? 0);
  }

  return starts.map((start, index) => ({
    start,
    end: index + 1 < starts.length ? (starts[index + 1] ?? speech.duration) : speech.duration,
  }));
};
