import type { PrescriptionFileType } from '@clinicai/shared';

/**
 * An uploaded file's type, from its own first bytes, or undefined.
 *
 * NOT FROM THE HEADER ALONE. A label is whatever the sender wrote, and the file is later
 * opened in a browser from a URL this platform signed. Only the three formats a phone camera
 * or a scanner produces are accepted, and each must start the way that format starts.
 *
 * Shared by the prescription upload (D-024) and the patient report upload (D-028), so the
 * two accept exactly the same files.
 */
export const sniffedFileType = (bytes: Uint8Array): PrescriptionFileType | undefined => {
  const starts = (...prefix: number[]): boolean => prefix.every((value, at) => bytes[at] === value);

  if (starts(0xff, 0xd8, 0xff)) {
    return 'image/jpeg';
  }

  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return 'image/png';
  }

  return starts(0x25, 0x50, 0x44, 0x46, 0x2d) ? 'application/pdf' : undefined;
};
