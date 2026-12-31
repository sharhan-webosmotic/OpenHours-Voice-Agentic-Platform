import { storedAdminGrants, type AdminGrants, type TeamRole } from '@clinicai/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { UserStatus } from '../../generated/prisma/enums.js';
import { uuidV7 } from '../../common/uuid.js';
import type { TenantDb } from '../../db/tenant-client.js';

/**
 * The ClinicAI team: the users of the two platform roles, and what each internal admin may do.
 *
 * EVERY QUERY NAMES THE TWO ROLES. These run in platform scope, where nothing is injected, so the
 * role is what keeps a clinic's own login out of reach of the team endpoints.
 */

const TEAM: { readonly role: { readonly in: TeamRole[] } } = {
  role: { in: ['SUPER_ADMIN', 'INTERNAL_ADMIN'] },
};

export type TeamMember = {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly role: TeamRole;
  readonly grants: AdminGrants;
  readonly active: boolean;
  readonly createdAt: Date;
  readonly lastLoginAt: Date | null;
};

const MEMBER = {
  id: true,
  fullName: true,
  email: true,
  role: true,
  adminGrants: true,
  status: true,
  createdAt: true,
  lastLoginAt: true,
} as const;

type MemberRow = Prisma.UserGetPayload<{ select: typeof MEMBER }>;

const toMember = ({ adminGrants, role, status, ...rest }: MemberRow): TeamMember => ({
  ...rest,
  role: role === 'SUPER_ADMIN' ? role : 'INTERNAL_ADMIN',
  grants: storedAdminGrants(adminGrants),
  active: status === UserStatus.ACTIVE,
});

/** Super admins first, then by name. */
export const listTeam = async (db: TenantDb): Promise<readonly TeamMember[]> => {
  const rows = await db.user.findMany({
    where: TEAM,
    orderBy: [{ role: 'asc' }, { fullName: 'asc' }, { id: 'asc' }],
    // The company's own staff, not a paged list. The cap keeps the query bounded all the same.
    take: 200,
    select: MEMBER,
  });
  return rows.map(toMember);
};

export const findMember = async (db: TenantDb, userId: string): Promise<TeamMember | null> => {
  const row = await db.user.findFirst({ where: { id: userId, ...TEAM }, select: MEMBER });
  return row === null ? null : toMember(row);
};

/** The column is empty for a super admin, whose access is the role. A CHECK holds that too. */
const grantsColumn = (role: TeamRole, grants: AdminGrants) =>
  role === 'INTERNAL_ADMIN' ? { ...grants } : Prisma.DbNull;

/** Creates the person and returns their id. A taken email surfaces as Prisma's P2002. */
export const createMember = async (
  db: TenantDb,
  input: {
    readonly fullName: string;
    readonly email: string;
    readonly role: TeamRole;
    readonly grants: AdminGrants;
    /** An argon2 hash. The plaintext never reaches this module. */
    readonly passwordHash: string;
  },
): Promise<string> => {
  const id = uuidV7();
  await db.user.create({
    data: {
      id,
      organisationId: null,
      email: input.email,
      fullName: input.fullName,
      passwordHash: input.passwordHash,
      role: input.role,
      status: UserStatus.ACTIVE,
      mustChangePassword: true,
      adminGrants: grantsColumn(input.role, input.grants),
    },
    select: { id: true },
  });
  return id;
};

export const saveAccess = async (
  db: TenantDb,
  userId: string,
  access: { readonly role: TeamRole; readonly grants: AdminGrants; readonly active: boolean },
): Promise<void> => {
  await db.user.update({
    where: { id: userId },
    data: {
      role: access.role,
      adminGrants: grantsColumn(access.role, access.grants),
      status: access.active ? UserStatus.ACTIVE : UserStatus.DEACTIVATED,
    },
    select: { id: true },
  });
};

/**
 * Whether records that have to be kept name this person, such as having looked at patient names.
 * The database refuses to delete a user any of these point at.
 */
export const isNamedInKeptRecords = async (db: TenantDb, userId: string): Promise<boolean> => {
  const row = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      _count: {
        select: {
          supportSessions: true,
          pairingCodes: true,
          signedInDevices: true,
          guardianConsents: true,
        },
      },
    },
  });
  return Object.values(row._count).some((count) => count > 0);
};

/** Deletes the login and its sessions for good. What the person did stays in the audit trail. */
export const deleteMember = async (db: TenantDb, userId: string): Promise<void> => {
  await db.user.delete({ where: { id: userId }, select: { id: true } });
};

/** A handover password, which has to be replaced, and which a lockout must not block. */
export const saveTemporaryPassword = async (
  db: TenantDb,
  userId: string,
  passwordHash: string,
): Promise<void> => {
  await db.user.update({
    where: { id: userId },
    data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null },
    select: { id: true },
  });
};
