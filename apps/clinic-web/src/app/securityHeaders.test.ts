import { describe, expect, it } from 'vitest';
import vercelJson from '../../vercel.json?raw';

/**
 * The headers Vercel sends with every page of the dashboard (1.6 M9).
 *
 * `vercel.json` cannot hold comments, so the reasons live in `docs/operations/deployment.md`
 * and this test holds the rules: the dashboard cannot be framed by another site
 * (clickjacking), runs only its own scripts, and loads patient files only from the storage
 * host. A later edit that loosens one of these fails here rather than in production.
 */

type HeaderRule = {
  readonly source: string;
  readonly headers: readonly { readonly key: string; readonly value: string }[];
};

type VercelConfig = { readonly headers?: readonly HeaderRule[] };

const STORAGE_HOST = 'https://s3.eu-central-003.backblazeb2.com';
/**
 * The API hosts the browser calls directly, since the move off the Vercel rewrite: the live
 * API on Render, and the clinic.webosmotic.com server it is moving to.
 */
const API_HOSTS = [
  'https://clinic.webosmotic.com',
  'https://openhours-voice-agentic-platform.onrender.com',
];

const config = JSON.parse(vercelJson) as VercelConfig;

const pageRule = (): HeaderRule => {
  const rule = config.headers?.find((candidate) => candidate.source === '/((?!api/).*)');
  if (rule === undefined) {
    throw new Error('vercel.json has no header rule for the pages');
  }
  return rule;
};

const header = (key: string): string | undefined =>
  pageRule().headers.find((candidate) => candidate.key === key)?.value;

const directive = (name: string): string[] => {
  const found = (header('Content-Security-Policy') ?? '')
    .split(';')
    .map((part) => part.trim().split(/\s+/))
    .find(([directiveName]) => directiveName === name);
  return found === undefined ? [] : found.slice(1);
};

describe('the dashboard security headers', () => {
  it('apply to every page but leave the proxied API responses to the API', () => {
    const matches = (path: string) => new RegExp(`^${pageRule().source}$`).test(path);

    expect(matches('/')).toBe(true);
    expect(matches('/patients/123')).toBe(true);
    expect(matches('/assets/index.js')).toBe(true);
    expect(matches('/api/v1/patients')).toBe(false);
  });

  it('refuse to be framed by any site', () => {
    expect(directive('frame-ancestors')).toEqual(["'none'"]);
    expect(header('X-Frame-Options')).toBe('DENY');
  });

  it('run only the application own scripts, with no inline script or eval', () => {
    expect(directive('script-src')).toEqual(["'self'"]);
    expect(directive('default-src')).toEqual(["'self'"]);
    expect(directive('object-src')).toEqual(["'none'"]);
    expect(directive('base-uri')).toEqual(["'self'"]);
  });

  it('load patient files from the storage host and nowhere else outside the app', () => {
    for (const name of ['img-src', 'media-src']) {
      const external = directive(name).filter((source) => source.startsWith('http'));
      expect(external, name).toEqual([STORAGE_HOST]);
    }
  });

  it('call only the API and the storage host outside the app', () => {
    const external = directive('connect-src').filter((source) => source.startsWith('http'));
    expect(external).toEqual([...API_HOSTS, STORAGE_HOST]);
    expect(directive('connect-src')).not.toContain('https:');
  });

  it('stop the browser guessing content types and sending the address to other sites', () => {
    expect(header('X-Content-Type-Options')).toBe('nosniff');
    expect(header('Referrer-Policy')).toBe('same-origin');
  });
});
