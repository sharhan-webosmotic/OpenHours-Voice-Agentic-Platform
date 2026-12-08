import { z } from 'zod';

/** A short-lived presigned URL to the Android app's APK, and how long it lives. */
export const androidApkUrlResponseSchema = z.object({
  /** Signed for the one configured APK and nothing else. Never a path on our API (D-007). */
  url: z.string(),
  expiresInSeconds: z.number(),
});

export type AndroidApkUrl = z.infer<typeof androidApkUrlResponseSchema>;
