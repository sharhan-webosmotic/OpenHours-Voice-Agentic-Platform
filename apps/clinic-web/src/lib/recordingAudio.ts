/**
 * A call recording decoded to raw audio in the browser, so its speech can be measured
 * (`features/calls/speechSync.ts`, 2026-12-23).
 *
 * NOT AN API CALL, which is why it is a plain `fetch` and not `packages/api-client`: it reads the
 * same short-lived signed storage link the player is already playing, without credentials. The
 * storage must allow this origin to READ the file (its CORS rule), which playing alone does not
 * need. When it does not, or the browser cannot decode it, this rejects and the transcript keeps
 * its length-based estimate.
 *
 * Decoded at 8 kHz, plenty for telling speech from silence and an eighth of the work of a music
 * rate. The channels are kept: stereo is how the agent's speech is told from the caller's.
 */
const ANALYSIS_RATE = 8000;

export type DecodedRecording = {
  readonly channels: readonly Float32Array[];
  readonly sampleRate: number;
};

export const decodeRecording = async (url: string): Promise<DecodedRecording> => {
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) {
    throw new Error(`recording fetch answered ${String(response.status)}`);
  }

  const buffer = await response.arrayBuffer();
  const context = new OfflineAudioContext(1, 1, ANALYSIS_RATE);
  const audio = await context.decodeAudioData(buffer);

  return {
    channels: Array.from({ length: audio.numberOfChannels }, (_, index) =>
      audio.getChannelData(index),
    ),
    sampleRate: audio.sampleRate,
  };
};
