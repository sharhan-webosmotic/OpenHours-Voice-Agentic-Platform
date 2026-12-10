import { createHash, randomBytes } from 'node:crypto';

/**
 * Opaque secret tokens: refresh tokens and device tokens.
 *
 * All are stored as a SHA-256 hash and never in plaintext, so a database dump cannot be
 * replayed as a credential. SHA-256 rather than argon2 on purpose: these are 256 bits of
 * machine-generated randomness, so there is nothing to brute-force and the lookup has to
 * be fast enough to run on every refresh.
 */

/** 256 bits, base64url. Collision and guessing are both infeasible at this size. */
export const generateOpaqueToken = (): string => randomBytes(32).toString('base64url');

export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');
