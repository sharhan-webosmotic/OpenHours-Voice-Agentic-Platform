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

type Turn = { readonly role: string; readonly text: string };

/** Speech shorter than this from the other side, mid-speech, is a click or a "hmm", not a reply. */
const BLIP_SECONDS = 0.4;

type Run = { start: number; end: number; readonly channel: number };

/** One speaker's speech until the other speaks: each block a line of the conversation. */
const speakerRuns = (segments: readonly SpeechSegment[]): Run[] => {
  const runs: Run[] = [];
  for (const segment of segments) {
    const last = runs.at(-1);
    if (last !== undefined && last.channel === segment.channel) {
      last.end = segment.end;
    } else if (segment.end - segment.start >= BLIP_SECONDS) {
      runs.push({ start: segment.start, end: segment.end, channel: segment.channel });
    }
  }
  return runs;
};

/**
 * STEREO: the transcript is matched to the speakers' blocks in order (2026-12-23, measured on a
 * real call: 31 blocks alternating agent and caller over three minutes, the transcript the same).
 *
 * WHICH CHANNEL IS THE AGENT is decided by how much each side says: the role with more words in the
 * transcript is the channel with more speech. Not by who is heard first: a real recording opened
 * with a click on the caller's line, and that swapped the speakers.
 *
 * The match is an alignment that keeps the order: a line takes the next block of its speaker, a
 * block nobody transcribed (a cough, a "hmm") is passed over, and two lines in a row from one side
 * may share a block. Where several matches are possible, the one whose block lengths best fit the
 * lines' lengths wins. Each line then starts when its speaker starts speaking.
 */
const stereoTimeline = (turns: readonly Turn[], speech: SpeechMap): number[] | undefined => {
  const spoken = [0, 1].map((channel) =>
    speech.segments
      .filter((segment) => segment.channel === channel)
      .reduce((sum, segment) => sum + segment.end - segment.start, 0),
  );
  const said = (role: string): number =>
    turns
      .filter((turn) => turn.role === role)
      .reduce((sum, turn) => sum + lineWeight(turn.text), 0);
  const agentChannel =
    said('AGENT') >= said('CALLER') === (spoken[1] ?? 0) >= (spoken[0] ?? 0) ? 1 : 0;
  const channelOf = (role: string): number | undefined =>
    role === 'AGENT' ? agentChannel : role === 'CALLER' ? 1 - agentChannel : undefined;

  const runs = speakerRuns(speech.segments);
  if (runs.length === 0) {
    return undefined;
  }

  /** How long a line is expected to take, from its share of its speaker's words and speech. */
  const expected = turns.map((turn) => {
    const channel = channelOf(turn.role);
    const total = said(turn.role);
    return channel === undefined || total === 0
      ? 0
      : (lineWeight(turn.text) / total) * (spoken[channel] ?? 0);
  });

  /**
   * A line without a block of its own shares the block before it (2026-12-23, a real call): a
   * caller's "hello" said over the agent's greeting is too quiet to win any slice, so the greeting
   * and the agent's next line arrive as one block with the "hello" inside it. Sharing costs 1. A
   * line before any block has nothing to share and is effectively dropped, so that costs 3: it is
   * what put the highlight on the third line while the greeting was being spoken.
   */
  const shareCost = (block: number): number => (block === 0 ? 3 : 1);
  const skipRun = (run: Run): number => 1 + Math.min(run.end - run.start, 5) * 0.2;
  const matchCost = (turn: number, run: Run): number => {
    const channel = channelOf(turns[turn]?.role ?? '');
    if (channel !== undefined && channel !== run.channel) {
      return Infinity;
    }
    return 0.3 * Math.abs(Math.log((run.end - run.start + 1) / ((expected[turn] ?? 0) + 1)));
  };

  const lines = turns.length;
  const blocks = runs.length;
  const cost = Array.from({ length: lines + 1 }, () => new Float64Array(blocks + 1).fill(Infinity));
  const step = Array.from({ length: lines + 1 }, () => new Int8Array(blocks + 1));
  cost[0]![0] = 0;
  for (let line = 0; line <= lines; line += 1) {
    for (let block = 0; block <= blocks; block += 1) {
      const here = cost[line]![block]!;
      if (!Number.isFinite(here)) {
        continue;
      }
      const run = runs[block];
      if (line < lines && run !== undefined) {
        const matched = here + matchCost(line, run);
        if (matched < cost[line + 1]![block + 1]!) {
          cost[line + 1]![block + 1] = matched;
          step[line + 1]![block + 1] = 1;
        }
      }
      if (run !== undefined && here + skipRun(run) < cost[line]![block + 1]!) {
        cost[line]![block + 1] = here + skipRun(run);
        step[line]![block + 1] = 2;
      }
      if (line < lines && here + shareCost(block) < cost[line + 1]![block]!) {
        cost[line + 1]![block] = here + shareCost(block);
        step[line + 1]![block] = 3;
      }
    }
  }
  if (!Number.isFinite(cost[lines]![blocks]!)) {
    return undefined;
  }

  /** Which block each line took, or -1 for a line sharing the block before. */
  const taken = new Array<number>(lines).fill(-1);
  for (let line = lines, block = blocks; line > 0 || block > 0;) {
    const move = step[line]![block];
    if (move === 1) {
      taken[line - 1] = block - 1;
      line -= 1;
      block -= 1;
    } else if (move === 2) {
      block -= 1;
    } else {
      line -= 1;
    }
  }

  // Lines sharing a block, whoever spoke them, split it by their length, in transcript order.
  const starts = new Array<number>(lines).fill(0);
  for (let line = 0; line < lines; line += 1) {
    const run = runs[taken[line] ?? -1];
    if (run === undefined) {
      starts[line] = starts[line - 1] ?? 0;
      continue;
    }
    const group = [line];
    for (let next = line + 1; next < lines && taken[next] === -1; next += 1) {
      group.push(next);
    }
    const weights = group.map((index) => lineWeight(turns[index]?.text ?? ''));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let before = 0;
    group.forEach((index, position) => {
      starts[index] = run.start + (before / total) * (run.end - run.start);
      before += weights[position] ?? 0;
    });
    line += group.length - 1;
  }
  return starts;
};

/**
 * Each line's place in the recording. Stereo is matched to the speakers' blocks; mono (or a stereo
 * match that fails) is laid along the speaking time. Empty when the recording has no measurable
 * speech, which sends the caller back to the length-based estimate.
 */
export const speechTimeline = (turns: readonly Turn[], speech: SpeechMap): readonly TurnSpan[] => {
  if (speech.segments.length === 0 || turns.length === 0) {
    return [];
  }

  const stereo = speech.channels >= 2 ? stereoTimeline(turns, speech) : undefined;
  if (stereo !== undefined) {
    return spansFrom(stereo, speech.duration);
  }

  // MONO: one stream, both voices in it.
  const channelOf = (_role: string): number | undefined => undefined;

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

  return spansFrom(starts, speech.duration);
};

/** Spans from starts. Lines are read in order, so a start never comes before the one above it. */
const spansFrom = (input: readonly number[], duration: number): readonly TurnSpan[] => {
  const starts = [...input];
  for (let index = 1; index < starts.length; index += 1) {
    starts[index] = Math.max(starts[index] ?? 0, starts[index - 1] ?? 0);
  }
  return starts.map((start, index) => ({
    start,
    end: index + 1 < starts.length ? (starts[index + 1] ?? duration) : duration,
  }));
};
