import { z } from 'zod';

/**
 * The ONLY reader of process.env in apps/api (see apps/api/CLAUDE.md).
 * Everything else imports `config`. Parse, do not trust.
 */

/** Comma-separated origin allow-list. Empty means "no cross-origin browser access". */
const originListSchema = z
  .string()
  .default('')
  .transform((raw) =>
    raw
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0),
  );

/**
 * Comma-separated IP addresses. Empty is only valid alongside an explicit decision to switch
 * the check off (`SARVAM_WEBHOOK_IP_CHECK_DISABLED`), which `configSchema` enforces.
 *
 * Trimmed and emptied-out entries dropped, like the origin list above, so a trailing comma
 * in an environment file does not become an entry that matches nothing.
 */
const addressListSchema = z
  .string()
  .default('')
  .transform((raw) =>
    raw
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0),
  );

/**
 * `false`, or the number of reverse-proxy hops to trust.
 *
 * Deliberately cannot be `true`. Express's `trust proxy: true` trusts the whole
 * X-Forwarded-For chain, which lets any client spoof its own address and evade a
 * rate limit keyed on IP. express-rate-limit rejects that setting for the same reason.
 */
const trustProxySchema = z
  .string()
  .default('false')
  .transform((raw) => raw.trim().toLowerCase())
  .refine((raw) => raw === 'false' || /^\d+$/.test(raw), {
    message: 'must be "false" or a number of proxy hops (never "true")',
  })
  .transform((raw) => (raw === 'false' ? (false as const) : Number.parseInt(raw, 10)));

/** The clinic dashboard's local address (docs/features/sign-in.md). */
const LOCAL_CLINIC_WEB_URL = 'http://app.clinicai.localhost:5173';

/** The admin console's local address (docs/features/sign-in.md). */
const LOCAL_ADMIN_WEB_URL = 'http://admin.clinicai.localhost:5174';

const configSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
      .default('info'),
    DATABASE_URL: z.string().min(1),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

    CORS_ALLOWED_ORIGINS: originListSchema,
    CORS_ALLOW_CREDENTIALS: z
      .enum(['true', 'false'])
      .default('true')
      .transform((raw) => raw === 'true'),

    TRUST_PROXY: trustProxySchema,
    /** Max JSON request body, in the byte-string form `express.json` accepts. */
    BODY_LIMIT: z.string().default('100kb'),
    /**
     * The Sarvam webhook's body limit. Larger than BODY_LIMIT because the body is a call's
     * whole transcript in two languages, and an invalid body is dropped rather than retried.
     */
    WEBHOOK_BODY_LIMIT: z.string().default('1mb'),

    /**
     * Signing key for access tokens. 32 bytes minimum: a shorter key weakens HS256 to
     * the point where the signature is the weakest part of the system.
     */
    JWT_SECRET: z.string().min(32),
    /** Access tokens are short-lived because they cannot be revoked once issued. */
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().max(90).default(14),
    /** Failed logins before the account locks. */
    LOGIN_MAX_FAILURES: z.coerce.number().int().positive().default(5),
    LOCKOUT_MINUTES: z.coerce.number().int().positive().default(15),
    /**
     * Login throttling. Per IP blunts a distributed sweep; per email stops one account
     * being ground down from many addresses. Configurable because the right numbers
     * differ between a test run, a single-tenant staging box and production behind a
     * load balancer.
     */
    /**
     * Voice tool calls allowed per clinic per minute, and per address before the clinic is
     * known.
     *
     * Tunable because the right number is a property of a clinic's call volume rather than
     * of the code, and because the only way to prove the limiter is keyed per clinic is to
     * lower it in a test and watch one clinic throttle while another does not. The defaults
     * and the arithmetic behind them are in `voice/tools.routes.ts`.
     */
    /**
     * Sarvam's management API, from `docs/sarvam-contract.md`.
     *
     * The key is OPTIONAL, and that is deliberate rather than lax: nothing on the clinic
     * dashboard needs it, the test suite must not have one, and an API that refused to boot
     * without a provider credential would be unrunnable for every developer who is not
     * working on the voice path. The adapter refuses at the point of use instead, which is a
     * clear error naming the missing setting rather than a process that will not start.
     */
    SARVAM_API_KEY: z.string().min(8).optional(),
    SARVAM_ORG_ID: z.string().min(1).optional(),
    SARVAM_WORKSPACE_ID: z.string().min(1).optional(),
    SARVAM_ANALYTICS_BASE_URL: z.url().default('https://apps.sarvam.ai/api/analytics'),
    /** Where the agents themselves are listed. Only ever read. */
    SARVAM_AUTHORING_BASE_URL: z.url().default('https://apps.sarvam.ai/api/app-authoring'),
    /**
     * Sarvam's published egress addresses (contract section 2). With the URL secret, this is
     * the control on the webhook (D-006). Configurable because they are a published fact about
     * somebody else's infrastructure, which can change without our deployment changing.
     */
    SARVAM_WEBHOOK_SOURCE_IPS: addressListSchema,
    /**
     * The ONLY way to run without the address check, and it has to be said out loud.
     *
     * An empty allow-list used to mean "off" silently, so the control D-006 names could be
     * missing in production with nobody having decided that. It is not simply required either,
     * because the contract still marks as UNKNOWN whether those addresses are the ones
     * webhooks come from, and a guessed list would refuse every real call. So startup needs
     * one of the two, and fails on neither or both (checked below).
     */
    SARVAM_WEBHOOK_IP_CHECK_DISABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    VOICE_TOOL_CALLS_PER_MINUTE_PER_CLINIC: z.coerce.number().int().positive().default(600),
    VOICE_TOOL_CALLS_PER_MINUTE_PER_ADDRESS: z.coerce.number().int().positive().default(3_000),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    AUTH_RATE_LIMIT_MAX_PER_IP: z.coerce.number().int().positive().default(10),
    AUTH_RATE_LIMIT_MAX_PER_EMAIL: z.coerce.number().int().positive().default(5),
    /** Set Secure on cookies. Off only for plain-HTTP local development. */
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((raw) => raw === 'true'),

    /**
     * ─── OBJECT STORAGE ─────────────────────────────────────────────────────────
     *
     * S3-compatible providers include B2, R2 (D-018), AWS S3 and server-hosted SeaweedFS.
     * They speak the same API, so the
     * provider is four environment variables rather than a code change: an endpoint, a
     * region, an addressing style and a pair of credentials.
     *
     * The variables keep their `AWS_` names where they already existed, because
     * `docker-compose.yml` and the local SeaweedFS setup use them and because the SDK
     * reads them as a fallback. They mean "S3-compatible credentials" here, not
     * "Amazon credentials".
     */

    /**
     * The S3 endpoint. EMPTY MEANS AWS, which is the only provider whose endpoint the
     * SDK can derive from a region on its own.
     *
     * R2 is `https://<account>.r2.cloudflarestorage.com`, local SeaweedFS is
     * `http://127.0.0.1:<port>`.
     */
    S3_ENDPOINT: z
      .string()
      .default('')
      .transform((raw) => raw.trim().replace(/\/+$/, ''))
      .refine((value) => value === '' || /^https?:\/\//.test(value), {
        message: 'must be empty (AWS) or an http(s) URL',
      }),

    /** Browser-facing media URL. Its path prefix is removed by the trusted proxy. */
    S3_PUBLIC_URL: z
      .string()
      .default('')
      .superRefine((value, ctx) => {
        if (value === '') return;
        try {
          const url = new URL(value);
          if (
            !['http:', 'https:'].includes(url.protocol) ||
            url.username !== '' ||
            url.password !== '' ||
            url.search !== '' ||
            url.hash !== '' ||
            !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/.test(url.pathname)
          ) {
            ctx.addIssue({
              code: 'custom',
              message:
                'must be an http(s) URL with a simple path, no credentials, query or fragment',
            });
          }
        } catch {
          ctx.addIssue({ code: 'custom', message: 'must be an http(s) URL' });
        }
      }),

    /**
     * `auto` for R2, a real region for AWS.
     *
     * R2 has one global namespace and requires the literal `auto`. Signing still needs
     * SOME region in the credential scope, which is why this cannot simply be omitted.
     */
    AWS_REGION: z.string().min(1).default('ap-south-1'),

    /**
     * Path-style addressing: `endpoint/bucket/key` rather than `bucket.endpoint/key`.
     *
     * TRUE FOR EVERYTHING EXCEPT AWS. R2 and SeaweedFS both serve buckets as a path
     * segment, and a virtual-hosted request to either resolves to a host that does not
     * exist, which fails as a DNS error rather than as anything a reader would connect
     * to addressing.
     */
    S3_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((raw) => raw === 'true'),

    AWS_ACCESS_KEY_ID: z.string().default(''),
    AWS_SECRET_ACCESS_KEY: z.string().default(''),

    /** Read-only fallback during a move to local storage. Never used for uploads/backups. */
    LEGACY_S3_ENDPOINT: z.union([z.literal(''), z.url()]).default(''),
    LEGACY_S3_REGION: z.string().default(''),
    LEGACY_S3_ACCESS_KEY_ID: z.string().default(''),
    LEGACY_S3_SECRET_ACCESS_KEY: z.string().default(''),
    LEGACY_RECORDINGS_BUCKET: z.string().default(''),

    /** Call recordings. PHI, private, and only ever served as a presigned URL (D-007). */
    RECORDINGS_BUCKET: z.string().default('clinicai-recordings'),
    /** Nightly database dumps. Separate bucket: a different lifecycle and a different blast radius. */
    BACKUPS_BUCKET: z.string().default('clinicai-backups'),

    /**
     * How long a presigned URL stays valid, in seconds.
     *
     * Five minutes by default and capped at an hour. A recording URL is a bearer
     * credential for patient audio: anyone holding the link can play it, so it has to
     * outlive the click and nothing more.
     */
    PRESIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().max(3600).default(300),

    /**
     * How a report PDF reaches the browser (D-029).
     *
     * `inline` (the default) returns the finished file in the response, so reports work on
     * a machine with no object storage. `storage` puts it in the recordings bucket under
     * `reports/<organisation>/<id>.pdf` and returns a presigned URL instead, which is how
     * D-007 wants large files served once storage is in place. Switching is configuration
     * only: the PDF and the screen are the same either way.
     */
    REPORT_PDF_DELIVERY: z.enum(['inline', 'storage']).default('inline'),

    /**
     * The mailbox the weekly report and a team member's sign-in email are sent from (D-048), over SMTP: for Gmail, smtp.gmail.com,
     * port 465, the address, and an APP PASSWORD (never the account's own password). All empty
     * means email is not configured: the weekly report is not sent and its test answers that it
     * cannot be. `json` as the host is the in-memory transport the tests use, which sends nothing.
     */
    REPORT_EMAIL_HOST: z.string().default(''),
    REPORT_EMAIL_PORT: z.coerce.number().int().min(1).max(65_535).default(465),
    REPORT_EMAIL_USER: z.string().default(''),
    REPORT_EMAIL_PASSWORD: z.string().default(''),
    REPORT_EMAIL_FROM_NAME: z.string().default('ClinicAI Reports'),
    /** Who a team member's sign-in email says it is from. The same mailbox, another name. */
    TEAM_EMAIL_FROM_NAME: z.string().default('ClinicAI'),

    /**
     * Whether this server sends the weekly reports that are due (D-048). `false` is for a
     * developer's machine or a test server whose mailbox is on for the team's sign-in emails: its
     * database can hold a real clinic's address. A test an admin sends by hand still goes.
     */
    WEEKLY_REPORT_AUTO_SEND: z
      .enum(['true', 'false'])
      .default('true')
      .transform((raw) => raw === 'true'),

    /**
     * Where the clinic dashboard is served, so a report PDF can link each appointment row to
     * `<this>/appointments?open=<id>`. The link carries the appointment's id and nothing else.
     *
     * Required in production, so a deployment never ships reports whose links point at a
     * developer's machine. Elsewhere it falls back to the local dashboard address.
     */
    CLINIC_WEB_URL: z.url({ protocol: /^https?$/ }).optional(),

    /**
     * Where the admin console is served, for the link in a new team member's sign-in email.
     * Optional in production too: without it the email is sent and simply has no link.
     */
    ADMIN_WEB_URL: z.url({ protocol: /^https?$/ }).optional(),

    /** How many days of database dumps to keep in the backups bucket. */
    BACKUP_RETENTION_DAYS: z.coerce.number().int().positive().max(3650).default(30),
  })
  .superRefine((value, ctx) => {
    if (
      value.S3_PUBLIC_URL !== '' &&
      (!value.S3_FORCE_PATH_STYLE ||
        (value.NODE_ENV === 'production' && !value.S3_PUBLIC_URL.startsWith('https://')))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_PUBLIC_URL'],
        message: 'requires path-style storage and HTTPS in production',
      });
    }
    const legacyFields = [
      'LEGACY_S3_ENDPOINT',
      'LEGACY_S3_REGION',
      'LEGACY_S3_ACCESS_KEY_ID',
      'LEGACY_S3_SECRET_ACCESS_KEY',
      'LEGACY_RECORDINGS_BUCKET',
    ] as const;
    if (legacyFields.some((field) => value[field] !== '')) {
      for (const field of legacyFields) {
        if (value[field].trim() === '') {
          ctx.addIssue({
            code: 'custom',
            path: [field],
            message: 'all legacy storage fields are required when fallback is enabled',
          });
        }
      }
    }
    // A wildcard origin with credentials lets any site read authenticated responses.
    // Browsers reject the combination anyway; failing at boot makes it un-deployable
    // rather than a surprise at runtime.
    if (value.CORS_ALLOW_CREDENTIALS && value.CORS_ALLOWED_ORIGINS.includes('*')) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ALLOWED_ORIGINS'],
        message: 'wildcard origin "*" cannot be combined with CORS_ALLOW_CREDENTIALS=true',
      });
    }

    /**
     * A non-AWS endpoint with virtual-hosted addressing is a misconfiguration that
     * fails as a DNS error at the first upload, which is a long way from its cause.
     */
    if (value.S3_ENDPOINT !== '' && !value.S3_FORCE_PATH_STYLE) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_FORCE_PATH_STYLE'],
        message:
          'a custom S3_ENDPOINT (R2, SeaweedFS, MinIO) needs path-style addressing: set S3_FORCE_PATH_STYLE=true',
      });
    }

    /**
     * The webhook's address check is either configured or deliberately switched off, never
     * missing by omission (D-006).
     */
    if (value.SARVAM_WEBHOOK_SOURCE_IPS.length === 0 && !value.SARVAM_WEBHOOK_IP_CHECK_DISABLED) {
      ctx.addIssue({
        code: 'custom',
        path: ['SARVAM_WEBHOOK_SOURCE_IPS'],
        message:
          'set the webhook source addresses, or set SARVAM_WEBHOOK_IP_CHECK_DISABLED=true to run without the check deliberately',
      });
    }

    if (value.SARVAM_WEBHOOK_SOURCE_IPS.length > 0 && value.SARVAM_WEBHOOK_IP_CHECK_DISABLED) {
      ctx.addIssue({
        code: 'custom',
        path: ['SARVAM_WEBHOOK_IP_CHECK_DISABLED'],
        message:
          'contradicts SARVAM_WEBHOOK_SOURCE_IPS: choose either an allow-list or a disabled check',
      });
    }

    /**
     * In production the credentials must be present. Locally they come from the compose
     * file, and in tests the storage client is never constructed, so an empty pair is
     * allowed to keep `pnpm test` runnable without secrets.
     */
    if (value.NODE_ENV === 'production') {
      for (const key of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'] as const) {
        if (value[key] === '') {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required in production',
          });
        }
      }
      if (value.CLINIC_WEB_URL === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['CLINIC_WEB_URL'],
          message: 'is required in production',
        });
      }
    }
  })
  .transform((value) => ({
    ...value,
    CLINIC_WEB_URL: value.CLINIC_WEB_URL ?? LOCAL_CLINIC_WEB_URL,
    ADMIN_WEB_URL:
      value.ADMIN_WEB_URL ?? (value.NODE_ENV === 'production' ? undefined : LOCAL_ADMIN_WEB_URL),
  }));

export type Config = Readonly<z.infer<typeof configSchema>>;

export const parseConfig = (env: NodeJS.ProcessEnv): Config => {
  const parsed = configSchema.safeParse(env);

  if (!parsed.success) {
    // Report which variables are wrong and why, never their values: process.env
    // holds secrets and this message reaches logs.
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration. ${problems}`);
  }

  return Object.freeze(parsed.data);
};

export const config: Config = parseConfig(process.env);
