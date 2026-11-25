import type { StorageClient } from '../../src/storage/object-storage.js';

/**
 * Object storage for the suites that drive whole requests without an S3 server.
 *
 * Records what was put, so a test can assert a file reached storage, and signs a fixed URL:
 * presigning is arithmetic over a key, and what matters to these suites is the route around
 * it. The real client is exercised against a real S3 server in `object-storage.test.ts`.
 */
export const stored: {
  readonly key: string;
  readonly contentType: string;
  readonly size: number;
}[] = [];

export const storageStub: StorageClient = {
  put: ({ key, contentType, body }) => {
    stored.push({ key, contentType, size: body.length });
    return Promise.resolve();
  },
  presignGet: ({ key }) => Promise.resolve(`https://storage.example.test/${key}?signed`),
  list: () => Promise.resolve([]),
  remove: () => Promise.resolve(),
};

/** The smallest bytes each accepted type starts with, as a phone or a scanner would send. */
export const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
export const PDF_BYTES = Buffer.from('%PDF-1.7\n%âã\n', 'latin1');
