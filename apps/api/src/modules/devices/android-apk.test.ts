import { describe, expect, it, vi } from 'vitest';
import { config } from '../../config.js';
import { ForbiddenError } from '../../common/errors.js';
import type { Principal } from '../../common/permissions.js';
import type { StorageClient } from '../../storage/object-storage.js';
import { ANDROID_APK_OBJECT_KEY, androidApkUrl } from './devices.service.js';

/**
 * The Android download link (2026-12-08).
 *
 * The control that matters is that the ONE fixed key is all this can ever sign: the APK sits
 * in the private bucket beside recordings, prescriptions and reports. So the tests pin the key
 * the storage is asked for and who may ask. Storage is a fake: signing itself is covered in
 * tests/object-storage.
 */

const principal = (role: Principal['role']): Principal => ({
  userId: '01930000-0000-7000-8000-0000000000aa',
  role,
  organisationId: '01930000-0000-7000-8000-000000000001',
});

const fakeStorage = () => {
  const presignGet = vi.fn<StorageClient['presignGet']>(() =>
    Promise.resolve('https://storage.test/signed?X-Amz-Signature=abc'),
  );
  return { storage: { presignGet } as unknown as StorageClient, presignGet };
};

describe('the Android download link', () => {
  it('is the uploaded ClinicAI.apk, a plain key at the bucket root', () => {
    expect(ANDROID_APK_OBJECT_KEY).toBe('ClinicAI.apk');
  });

  it('signs exactly the APK in the private bucket, for five minutes', async () => {
    const { storage, presignGet } = fakeStorage();

    const link = await androidApkUrl(principal('CLINIC_OWNER'), storage);

    expect(presignGet).toHaveBeenCalledTimes(1);
    expect(presignGet).toHaveBeenCalledWith({
      bucket: config.RECORDINGS_BUCKET,
      key: 'ClinicAI.apk',
      expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS,
    });
    expect(link).toEqual({
      url: 'https://storage.test/signed?X-Amz-Signature=abc',
      expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS,
    });
  });

  it.each(['CLINIC_OWNER', 'CLINIC_MANAGER'] as const)(
    'gives %s a link, as the Mobile App page admits them',
    async (role) => {
      const { storage } = fakeStorage();

      await expect(androidApkUrl(principal(role), storage)).resolves.toMatchObject({
        url: expect.any(String) as string,
      });
    },
  );

  it.each(['DOCTOR', 'STAFF'] as const)(
    'refuses %s, who cannot open the Mobile App page, and signs nothing',
    async (role) => {
      const { storage, presignGet } = fakeStorage();

      await expect(androidApkUrl(principal(role), storage)).rejects.toBeInstanceOf(ForbiddenError);
      expect(presignGet).not.toHaveBeenCalled();
    },
  );
});
