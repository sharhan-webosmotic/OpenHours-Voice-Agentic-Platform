import { beforeEach, describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import type { Principal } from '../../common/permissions.js';

/**
 * The import's transaction must carry its own time limit (D-030).
 *
 * The database test imports a full file of 1,000 rows, but whether that file crosses Prisma's
 * 5-second default depends on how busy the machine is, so it cannot be trusted to catch the
 * limit being dropped. This can: the scope helper is replaced, and the test asserts what the
 * import asked it for. The database tests prove a limit, once asked for, is honoured.
 */

const { withOrganisationScope } = vi.hoisted(() => ({ withOrganisationScope: vi.fn() }));

vi.mock('../../db/principal-scope.js', () => ({ withOrganisationScope }));
vi.mock('../patients/patients.service.js', () => ({
  clinicToday: vi.fn(),
  createWithin: vi.fn(),
}));
vi.mock('../audit/audit.service.js', () => ({ record: vi.fn() }));
vi.mock('./patient-import.repository.js', () => ({ registeredOnPhones: vi.fn() }));

const { IMPORT_TRANSACTION_TIMEOUT_MS, importPatients } =
  await import('./patient-import.service.js');

const owner: Principal = {
  userId: '01930000-0000-7000-8000-00000000a001',
  role: 'CLINIC_OWNER',
  organisationId: '01930000-0000-7000-8000-00000000b001',
};

const oneRowFile = async (): Promise<Uint8Array> => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Patients');
  sheet.addRow(['Full name', 'Phone']);
  sheet.addRow(['Synthetic Patient', '9876543210']);
  return new Uint8Array(await book.xlsx.writeBuffer());
};

beforeEach(() => {
  withOrganisationScope.mockReset();
  withOrganisationScope.mockResolvedValue({});
});

describe('the import transaction’s time limit', () => {
  it('is 60 seconds, well above what a full file of 1,000 rows needs', () => {
    expect(IMPORT_TRANSACTION_TIMEOUT_MS).toBe(60_000);
  });

  it.each([
    ['the import', false],
    ['the dry run', true],
  ])('is asked for by %s', async (_label, dryRun) => {
    await importPatients(owner, await oneRowFile(), dryRun);

    expect(withOrganisationScope).toHaveBeenCalledTimes(1);
    expect(withOrganisationScope).toHaveBeenCalledWith(
      owner,
      owner.organisationId,
      'patients.import',
      expect.any(Function),
      { timeoutMs: IMPORT_TRANSACTION_TIMEOUT_MS },
    );
  });
});
