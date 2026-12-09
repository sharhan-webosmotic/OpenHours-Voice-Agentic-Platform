import { REDACTED } from './redaction.js';

/**
 * Paths whose next segment is a credential.
 *
 * The Sarvam webhook carries its per-clinic secret IN THE PATH (D-006), because Sarvam
 * documents no signature scheme. D-012 stores that secret only as a hash so nobody can read
 * it back, and the request logger was writing it out in full on every delivery (Feature 3
 * review, C3). A prefix added here is redacted everywhere a URL is logged.
 */
const SECRET_BEARING_PREFIXES: readonly string[] = ['/webhooks/sarvam/'];

/**
 * Query parameters whose VALUE may be logged: paging, sorting, periods, statuses and ids.
 *
 * AN ALLOW-LIST, NOT A DENY-LIST (2026-12-09). The patients list takes its search as
 * `?q=`, so every search wrote the name or number typed into the request log, twice: in
 * the URL and in pino-http's parsed `query`. A parameter added later is redacted until
 * somebody decides its value is safe and adds it here.
 */
const LOGGABLE_QUERY_KEYS: ReadonlySet<string> = new Set([
  'cursor',
  'limit',
  'sort',
  'direction',
  'from',
  'to',
  'range',
  'week',
  'today',
  'date',
  'status',
  'outcome',
  'type',
  'page',
  'pagesize',
  'retry',
  'doctorid',
  'serviceid',
  'patientid',
  'appointmentid',
]);

const isLoggableQueryKey = (key: string): boolean => LOGGABLE_QUERY_KEYS.has(key.toLowerCase());

/**
 * "a=1&q=Asha" -> "a=1&q=[REDACTED]". Every key stays, so the line still says what was asked.
 * The key is decoded by URLSearchParams, which never throws on a malformed escape.
 */
const redactQueryString = (query: string): string =>
  query
    .split('&')
    .map((pair) => {
      const at = pair.indexOf('=');
      if (at === -1) {
        return pair;
      }
      const key = pair.slice(0, at);
      const [decoded = ''] = new URLSearchParams(`${key}=`).keys();
      return isLoggableQueryKey(decoded) ? pair : `${key}=${REDACTED}`;
    })
    .join('&');

const redactPath = (path: string): string => {
  for (const prefix of SECRET_BEARING_PREFIXES) {
    const at = path.indexOf(prefix);

    if (at !== -1) {
      const start = at + prefix.length;
      const rest = path.slice(start);
      const end = rest.indexOf('/');

      return `${path.slice(0, start)}${REDACTED}${end === -1 ? '' : rest.slice(end)}`;
    }
  }

  return path;
};

/** The URL with any credential segment and any query value not known to be safe replaced. */
export const redactUrl = (url: string): string => {
  const hash = url.indexOf('#');
  const withoutHash = hash === -1 ? url : url.slice(0, hash);
  const question = withoutHash.indexOf('?');
  const path = question === -1 ? withoutHash : withoutHash.slice(0, question);
  const query = question === -1 ? undefined : withoutHash.slice(question + 1);

  return `${redactPath(path)}${query === undefined ? '' : `?${redactQueryString(query)}`}`;
};

/** pino-http's parsed `query`, with the same allow-list applied to its values. */
const redactQueryObject = (query: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(query).map(([key, value]) => [key, isLoggableQueryKey(key) ? value : REDACTED]),
  );

/**
 * A pino-http request serializer that runs AFTER the standard one, so it receives the plain
 * object the standard serializer built and rewrites only its URL and its parsed query.
 *
 * `params` needs nothing here: Express names the matched segment `secret`, and that key is
 * already scrubbed at any depth by `common/redaction.ts`.
 */
export const redactRequestUrl = (serialized: Record<string, unknown>): Record<string, unknown> => ({
  ...serialized,
  ...(typeof serialized.url === 'string' ? { url: redactUrl(serialized.url) } : {}),
  ...(isRecord(serialized.query) ? { query: redactQueryObject(serialized.query) } : {}),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
