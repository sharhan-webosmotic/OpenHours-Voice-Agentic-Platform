import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GenericContainer,
  Network,
  Wait,
  type StartedNetwork,
  type StartedTestContainer,
} from 'testcontainers';
import { CreateBucketCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  createObjectStorage,
  createS3Client,
  type StorageClient,
} from '../src/storage/object-storage.js';
import { makeTestConfig } from '../src/test-support/config.js';

const BUCKET = 'clinicai-recordings';
const KEY = 'patient-reports/org-test/private image+report';
const BODY = 'synthetic-private-report';
const ACCESS_KEY = 'synthetic-proxy-access-key';
const SECRET_KEY = 'synthetic-proxy-secret-key';
let network: StartedNetwork | undefined;
let gateway: StartedTestContainer | undefined;
let proxy: StartedTestContainer | undefined;
let storage: StorageClient;
let publicOrigin: string;

beforeAll(async () => {
  network = await new Network().start();
  gateway = await new GenericContainer('chrislusf/seaweedfs:3.97')
    .withNetwork(network)
    .withNetworkAliases('storage')
    .withCopyContentToContainer([
      {
        target: '/etc/s3-identities.json',
        content: JSON.stringify({
          identities: [
            {
              name: 'synthetic',
              credentials: [{ accessKey: ACCESS_KEY, secretKey: SECRET_KEY }],
              actions: ['Admin', 'Read', 'Write', 'List'],
            },
          ],
        }),
      },
    ])
    .withCommand([
      'server',
      '-dir=/data',
      '-ip=0.0.0.0',
      '-master.volumeSizeLimitMB=64',
      '-s3',
      '-s3.port=8333',
      '-s3.config=/etc/s3-identities.json',
    ])
    .withExposedPorts(8333)
    .withWaitStrategy(Wait.forHttp('/', 8333).forStatusCodeMatching(() => true))
    .withStartupTimeout(120_000)
    .start();

  // Test the actual deployment snippet, not a reimplementation of its path rewriting.
  const snippet = (
    await readFile(new URL('../../../infra/storage/nginx.conf.example', import.meta.url), 'utf8')
  ).replace('http://127.0.0.1:8333', 'http://storage_gateway');
  const split = snippet.indexOf('location = /files');
  const nginxConfig = `events {}\nhttp { upstream storage_gateway { server storage:8333; }\n${snippet.slice(0, split)}\nserver { listen 80; ${snippet.slice(split)} } }`;
  proxy = await new GenericContainer('nginx:1.28.0-alpine')
    .withNetwork(network)
    .withCopyContentToContainer([{ target: '/etc/nginx/nginx.conf', content: nginxConfig }])
    .withExposedPorts(80)
    .withWaitStrategy(Wait.forHttp('/files', 80).forStatusCode(404))
    .withStartupTimeout(120_000)
    .start();
  publicOrigin = `http://${proxy.getHost()}:${String(proxy.getMappedPort(80))}`;
  const appConfig = makeTestConfig({
    S3_ENDPOINT: `http://${gateway.getHost()}:${String(gateway.getMappedPort(8333))}`,
    S3_PUBLIC_URL: `${publicOrigin}/files`,
    AWS_REGION: 'us-east-1',
    AWS_ACCESS_KEY_ID: ACCESS_KEY,
    AWS_SECRET_ACCESS_KEY: SECRET_KEY,
    RECORDINGS_BUCKET: BUCKET,
  });
  const client = createS3Client(appConfig);
  await client.send(new CreateBucketCommand({ Bucket: BUCKET }));
  storage = createObjectStorage(client, appConfig);
  await storage.put({ bucket: BUCKET, key: KEY, body: BODY, contentType: 'text/plain' });
}, 180_000);

afterAll(async () => {
  await proxy?.stop();
  await gateway?.stop();
  await network?.stop();
});

describe('private same-domain /files route', () => {
  it('serves a signed object through the real proxy with encoding preserved and no caching', async () => {
    const url = await storage.presignGet({ bucket: BUCKET, key: KEY });
    expect(new URL(url).pathname.startsWith('/files/')).toBe(true);
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await response.text()).toBe(BODY);
  });

  it('refuses the same file without a signature', async () => {
    const url = new URL(await storage.presignGet({ bucket: BUCKET, key: KEY }));
    url.search = '';
    expect((await fetch(url)).status).toBe(403);
  });

  it('rejects a tampered signature', async () => {
    const url = new URL(await storage.presignGet({ bucket: BUCKET, key: KEY }));
    url.searchParams.set('X-Amz-Signature', '0'.repeat(64));
    expect((await fetch(url)).status).toBe(403);
  });

  it('rejects an expired link without waiting for the clock', async () => {
    const signingClient = createS3Client(
      makeTestConfig({
        S3_ENDPOINT: publicOrigin,
        AWS_REGION: 'us-east-1',
        AWS_ACCESS_KEY_ID: ACCESS_KEY,
        AWS_SECRET_ACCESS_KEY: SECRET_KEY,
      }),
    );
    const url = new URL(
      await getSignedUrl(signingClient, new GetObjectCommand({ Bucket: BUCKET, Key: KEY }), {
        expiresIn: 300,
        signingDate: new Date(Date.now() - 3_600_000),
      }),
    );
    url.pathname = `/files${url.pathname}`;
    expect((await fetch(url)).status).toBe(403);
  });

  it('preserves range downloads for audio seeking', async () => {
    const response = await fetch(await storage.presignGet({ bucket: BUCKET, key: KEY }), {
      headers: { Range: 'bytes=0-8' },
    });
    expect(response.status).toBe(206);
    expect(await response.text()).toBe('synthetic');
  });

  it.each([
    '/files',
    '/files/',
    '/files/clinicai-recordings/',
    '/files/clinicai-backups/postgres/dump.gz',
  ])('does not expose listing or backups at %s', async (path) => {
    expect((await fetch(`${publicOrigin}${path}`)).status).toBe(404);
  });

  it('rejects uploads through the browser-facing route', async () => {
    const url = await storage.presignGet({ bucket: BUCKET, key: KEY });
    expect((await fetch(url, { method: 'PUT', body: 'synthetic' })).status).toBe(403);
  });
});
