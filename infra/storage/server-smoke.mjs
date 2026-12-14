// Synthetic data only. Never print a signed URL or credentials.
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
const sdk = createRequire('/opt/clinicai/apps/api/package.json');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } =
  sdk('@aws-sdk/client-s3');
const { getSignedUrl } = sdk('@aws-sdk/s3-request-presigner');

async function main() {
  const credentials = {
    accessKeyId: process.env.LOCAL_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: process.env.LOCAL_STORAGE_SECRET_ACCESS_KEY,
  };
  const settings = { region: 'us-east-1', forcePathStyle: true, credentials };
  const internal = new S3Client({
    ...settings,
    endpoint: `http://127.0.0.1:${process.env.LOCAL_STORAGE_PORT}`,
  });
  const origin = `https://${process.env.STORAGE_DOMAIN}`;
  const external = new S3Client({ ...settings, endpoint: origin });
  const Bucket = process.env.LOCAL_STORAGE_BUCKET;
  const Key = `reports/storage-verification/${randomUUID()} space+test.txt`;
  const Body = 'clinicai synthetic storage verification';
  try {
    await internal.send(new PutObjectCommand({ Bucket, Key, Body, ContentType: 'text/plain' }));
    const signed = new URL(
      await getSignedUrl(external, new GetObjectCommand({ Bucket, Key }), { expiresIn: 60 }),
    );
    signed.pathname = `/files${signed.pathname}`;
    const response = await fetch(signed, {
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });
    if (
      response.status !== 200 ||
      (await response.text()) !== Body ||
      !response.headers.get('cache-control')?.includes('no-store')
    ) {
      throw new Error('Signed content or cache policy failed');
    }
    const range = await fetch(signed, {
      headers: { Range: 'bytes=0-7' },
      signal: AbortSignal.timeout(20000),
    });
    if (range.status !== 206 || (await range.text()) !== Body.slice(0, 8))
      throw new Error('Range failed');
    const unsigned = new URL(signed);
    unsigned.search = '';
    const tampered = new URL(signed);
    tampered.searchParams.set('X-Amz-Signature', '0'.repeat(64));
    for (const url of [unsigned, tampered]) {
      const denied = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
      if (denied.status !== 403) throw new Error('Private access failed');
      await denied.arrayBuffer();
    }
    for (const path of [`/files/${Bucket}/`, '/files/clinicai-backups/postgres/test.sql']) {
      const denied = await fetch(`${origin}${path}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
      });
      if (denied.status !== 404) throw new Error('Path restriction failed');
      await denied.arrayBuffer();
    }
  } finally {
    await internal.send(new DeleteObjectCommand({ Bucket, Key }));
    internal.destroy();
    external.destroy();
  }
}
main()
  .then(() =>
    process.stdout.write('Public signed download, range, private access and path checks passed.\n'),
  )
  .catch(() => {
    process.stderr.write('Storage smoke check failed; no credentials or file URLs printed.\n');
    process.exitCode = 1;
  });
