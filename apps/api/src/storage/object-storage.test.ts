import { describe, expect, it, vi } from 'vitest';
import { backupKey, createObjectStorage, createS3Client, recordingKey } from './object-storage.js';
import { parseConfig } from '../config.js';
import { makeTestConfig } from '../test-support/config.js';

/**
 * The configuration mapping, which is the part of this module that decides WHICH provider
 * it is talking to.
 *
 * Driven against the client's resolved configuration rather than by sending anything: these
 * assertions are about what the SDK was told, and sending is what the integration test in
 * `tests/object-storage.test.ts` does against a real server.
 */

const resolve = async (client: ReturnType<typeof createS3Client>) => ({
  endpoint: await client.config
    .endpoint?.()
    .then((value) => (value === undefined ? undefined : `${value.protocol}//${value.hostname}`)),
  region: await client.config.region(),
  forcePathStyle: client.config.forcePathStyle,
});

describe('createS3Client', () => {
  it('uses a custom endpoint with path-style addressing, which is what R2 needs', async () => {
    const client = createS3Client(
      makeTestConfig({
        S3_ENDPOINT: 'https://account123.r2.cloudflarestorage.com',
        AWS_REGION: 'auto',
        S3_FORCE_PATH_STYLE: true,
      }),
    );

    expect(await resolve(client)).toMatchObject({
      endpoint: 'https://account123.r2.cloudflarestorage.com',
      region: 'auto',
      forcePathStyle: true,
    });
  });

  it('omits the endpoint entirely when none is configured, so the SDK derives the AWS one', async () => {
    /**
     * Omitted, not empty. Passing `endpoint: ''` makes the SDK try to parse it as a URL,
     * which fails at the first request rather than at construction, a long way from the
     * cause.
     */
    const client = createS3Client(
      makeTestConfig({ S3_ENDPOINT: '', AWS_REGION: 'ap-south-1', S3_FORCE_PATH_STYLE: false }),
    );

    const resolved = await resolve(client);

    expect(resolved.region).toBe('ap-south-1');
    expect(resolved.forcePathStyle).toBe(false);
    /**
     * `undefined`, not a string: with no endpoint configured the SDK leaves the field unset
     * and its endpoint resolver derives `s3.<region>.amazonaws.com` per request. That is the
     * behaviour being relied on, and asserting the absence is what catches a future change
     * that starts passing an empty string instead.
     */
    expect(resolved.endpoint).toBeUndefined();
  });

  it('passes credentials explicitly rather than leaving them to the provider chain', async () => {
    const client = createS3Client(
      makeTestConfig({ AWS_ACCESS_KEY_ID: 'key-id', AWS_SECRET_ACCESS_KEY: 'secret' }),
    );

    // The chain would otherwise reach for an instance profile, which a Lightsail box does
    // not have: a slow failure with a message about metadata rather than about credentials.
    expect(await client.config.credentials()).toMatchObject({ accessKeyId: 'key-id' });
  });
});

describe('the keys', () => {
  it('puts the organisation first in a recording key, so a clinic is one prefix', () => {
    // `wav`, which is what docs/sarvam-contract.md section 5 says the provider sends.
    expect(recordingKey('org-1', 'call-9')).toBe('recordings/org-1/call-9.wav');
  });

  it('builds a dated, sortable backup key', () => {
    expect(backupKey(new Date('2026-11-02T18:30:00.000Z'))).toBe(
      'postgres/2026/11/02/clinicai-2026-11-02T18-30-00-000Z.sql.gz',
    );
  });

  it('pads single-digit months and days, so keys sort lexicographically', () => {
    // Without padding, `postgres/2026/9/` sorts after `postgres/2026/10/` and a retention
    // sweep that walks keys in order deletes the wrong ones.
    expect(backupKey(new Date('2026-09-05T00:00:00.000Z'))).toContain('postgres/2026/09/05/');
  });

  it('contains no patient identifier of any kind', () => {
    // A key reaches provider logs, bucket listings and billing exports, none of which this
    // product controls. Ids only, which this asserts structurally.
    expect(recordingKey('org-1', 'call-9')).toMatch(/^recordings\/[\w-]+\/[\w-]+\.wav$/);
  });
});

const migrationStorage = () => {
  const appConfig = makeTestConfig({
    S3_ENDPOINT: 'https://files.example.test',
    LEGACY_S3_ENDPOINT: 'https://b2.example.test',
    LEGACY_S3_REGION: 'us-west-004',
    LEGACY_S3_ACCESS_KEY_ID: 'legacy-key',
    LEGACY_S3_SECRET_ACCESS_KEY: 'legacy-secret',
    LEGACY_RECORDINGS_BUCKET: 'old-media',
  });
  const primary = createS3Client(appConfig);
  const legacy = createS3Client({ ...appConfig, S3_ENDPOINT: appConfig.LEGACY_S3_ENDPOINT });
  const primarySend = vi.spyOn(primary, 'send').mockResolvedValue(undefined);
  const legacySend = vi.spyOn(legacy, 'send').mockResolvedValue(undefined);
  return {
    storage: createObjectStorage(primary, appConfig, legacy),
    primarySend,
    legacySend,
    appConfig,
  };
};

describe('local media during B2 migration', () => {
  it('uses the public path for links while writes stay on the internal endpoint', async () => {
    const appConfig = makeTestConfig({ S3_PUBLIC_URL: 'https://clinic.webosmotic.com/files/' });
    const client = createS3Client(appConfig);
    const send = vi.spyOn(client, 'send').mockResolvedValue(undefined);
    const storage = createObjectStorage(client, appConfig);
    const key = 'patient-reports/org/file with spaces+plus';
    await storage.put({
      bucket: appConfig.RECORDINGS_BUCKET,
      key,
      body: 'synthetic',
      contentType: 'image/png',
    });
    const url = new URL(await storage.presignGet({ bucket: appConfig.RECORDINGS_BUCKET, key }));
    expect(url.origin).toBe('https://clinic.webosmotic.com');
    expect(url.pathname).toBe(
      '/files/test-recordings/patient-reports/org/file%20with%20spaces%2Bplus',
    );
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(await client.config.endpoint?.()).toMatchObject({ hostname: '127.0.0.1' });
    expect(send).toHaveBeenCalledOnce();
  });

  it('leaves legacy B2 links unchanged when a public path is configured', async () => {
    const { appConfig } = migrationStorage();
    const withPublicUrl = { ...appConfig, S3_PUBLIC_URL: 'https://clinic.webosmotic.com/files' };
    const client = createS3Client(withPublicUrl);
    vi.spyOn(client, 'send').mockRejectedValue(
      Object.assign(new Error('missing'), { $metadata: { httpStatusCode: 404 } }),
    );
    const url = new URL(
      await createObjectStorage(client, withPublicUrl).presignGet({
        bucket: appConfig.RECORDINGS_BUCKET,
        key: 'file',
      }),
    );
    expect(url.hostname).toBe('b2.example.test');
    expect(url.pathname).toBe('/old-media/file');
  });
  it.each(['recordings/org/call.wav', 'patient-reports/org/report', 'prescriptions/org/file'])(
    'signs the local copy of %s when present',
    async (key) => {
      const { storage, primarySend, legacySend } = migrationStorage();
      const url = await storage.presignGet({ bucket: 'test-recordings', key });
      expect(new URL(url).hostname).toBe('files.example.test');
      expect(new URL(url).pathname).toBe(`/test-recordings/${key}`);
      expect(primarySend).toHaveBeenCalledOnce();
      expect(legacySend).not.toHaveBeenCalled();
    },
  );

  it('signs the same key in the old bucket only when local storage answers 404', async () => {
    const { storage, primarySend } = migrationStorage();
    primarySend.mockRejectedValue(
      Object.assign(new Error('missing'), { $metadata: { httpStatusCode: 404 } }),
    );
    const url = new URL(
      await storage.presignGet({ bucket: 'test-recordings', key: 'patient-reports/org/report' }),
    );
    expect(url.hostname).toBe('b2.example.test');
    expect(url.pathname).toBe('/old-media/patient-reports/org/report');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
  });

  it.each([403, 500, 503, undefined])('does not mask a primary failure (%s)', async (status) => {
    const { storage, primarySend } = migrationStorage();
    const error = Object.assign(new Error('unavailable'), {
      $metadata: { httpStatusCode: status },
    });
    primarySend.mockRejectedValue(error);
    await expect(storage.presignGet({ bucket: 'test-recordings', key: 'file' })).rejects.toBe(
      error,
    );
  });

  it('writes new files only to primary storage, even if it fails', async () => {
    const { storage, primarySend, legacySend } = migrationStorage();
    const input = {
      bucket: 'test-recordings',
      key: 'new',
      body: 'synthetic',
      contentType: 'text/plain',
    };
    await storage.put(input);
    const error = new Error('disk full');
    primarySend.mockRejectedValue(error);
    await expect(storage.put(input)).rejects.toBe(error);
    expect(legacySend).not.toHaveBeenCalled();
  });

  it('never falls back for backups', async () => {
    const { storage, primarySend } = migrationStorage();
    const url = new URL(await storage.presignGet({ bucket: 'test-backups', key: 'dump.sql.gz' }));
    expect(url.hostname).toBe('files.example.test');
    expect(primarySend).not.toHaveBeenCalled();
  });

  it('keeps the existing no-HEAD behaviour when fallback is disabled', async () => {
    const appConfig = makeTestConfig();
    const client = createS3Client(appConfig);
    const send = vi.spyOn(client, 'send');
    await createObjectStorage(client, appConfig).presignGet({
      bucket: 'test-recordings',
      key: 'file',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('constructs a legacy signer from configured credentials', async () => {
    const { appConfig } = migrationStorage();
    const client = createS3Client(appConfig);
    vi.spyOn(client, 'send').mockRejectedValue(
      Object.assign(new Error('missing'), { $metadata: { httpStatusCode: 404 } }),
    );
    const url = new URL(
      await createObjectStorage(client, appConfig).presignGet({
        bucket: 'test-recordings',
        key: 'file',
      }),
    );
    expect(url.searchParams.get('X-Amz-Credential')).toContain('legacy-key/');
  });
});

describe('legacy storage environment validation', () => {
  const env = {
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/test',
    JWT_SECRET: 'synthetic-key-at-least-thirty-two-bytes',
    SARVAM_WEBHOOK_IP_CHECK_DISABLED: 'true',
  };

  it('defaults to no fallback', () => {
    expect(parseConfig(env).LEGACY_S3_ENDPOINT).toBe('');
  });

  it.each([
    'https://user:secret@example.com/files',
    'https://example.com/files?token=secret',
    'https://example.com/files#fragment',
    'ftp://example.com/files',
    'https://example.com/a%20b',
  ])('rejects unsafe public storage URL %s', (url) => {
    expect(() => parseConfig({ ...env, S3_PUBLIC_URL: url })).toThrow('S3_PUBLIC_URL');
  });

  it('accepts a same-domain files path', () => {
    expect(
      parseConfig({ ...env, S3_PUBLIC_URL: 'https://clinic.webosmotic.com/files' }).S3_PUBLIC_URL,
    ).toBe('https://clinic.webosmotic.com/files');
  });

  it('rejects incomplete settings without disclosing credentials', () => {
    expect(() => parseConfig({ ...env, LEGACY_S3_SECRET_ACCESS_KEY: 'private-secret' })).toThrow(
      'LEGACY_S3_ENDPOINT',
    );
    expect(() =>
      parseConfig({ ...env, LEGACY_S3_SECRET_ACCESS_KEY: 'private-secret' }),
    ).not.toThrow('private-secret');
  });

  it('accepts a complete fallback configuration', () => {
    expect(
      parseConfig({
        ...env,
        LEGACY_S3_ENDPOINT: 'https://b2.example.test',
        LEGACY_S3_REGION: 'us-west-004',
        LEGACY_S3_ACCESS_KEY_ID: 'synthetic-key',
        LEGACY_S3_SECRET_ACCESS_KEY: 'synthetic-secret',
        LEGACY_RECORDINGS_BUCKET: 'old-media',
      }).LEGACY_RECORDINGS_BUCKET,
    ).toBe('old-media');
  });
});
