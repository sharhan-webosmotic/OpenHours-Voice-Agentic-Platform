import type { ActivityAction, AdminGrants, TeamRole } from '@clinicai/shared';

/**
 * What the platform team reads about a clinic beyond its configuration: paths and response types.
 *
 * Appointments, patients and calls are not here. The admin console reads the same three endpoints
 * the clinic dashboard does, naming the clinic, and the API answers it with the names, numbers and
 * notes as null.
 */
export const PLATFORM_PATHS = {
  agents: '/api/v1/platform/agents',
  activity: '/api/v1/audit-logs/activity',
  figures: '/api/v1/analytics/figures',
  myPermissions: '/api/v1/platform/me/permissions',
  team: '/api/v1/platform/team',
} as const;

export type ActivityEntry = {
  readonly id: string;
  readonly at: string;
  readonly action: ActivityAction;
  /** Null when the person's account no longer exists. */
  readonly actorName: string | null;
  /** Whose sign-in it was about, for a change to a person. */
  readonly personName: string | null;
  readonly clinic: { readonly id: string; readonly name: string } | null;
};

export type ActivityPage = {
  readonly items: readonly ActivityEntry[];
  readonly nextCursor: string | null;
};

export const FIGURE_RANGES = ['7d', '30d'] as const;

export type FigureRange = (typeof FIGURE_RANGES)[number];

/** A clinic's totals for a period. Counts only: billing stays with the clinic (D-031). */
export type ClinicFigures = {
  readonly range: FigureRange;
  readonly callsAnswered: number;
  readonly bookedByAi: number;
  readonly bookedByStaff: number;
  readonly visitsCompleted: number;
  readonly cancelled: number;
  readonly noShows: number;
  readonly newPatients: number;
};

/** An agent on the Sarvam account: what Sarvam says, and beside it what our own records say. */
export type PlatformAgent = {
  readonly deploymentId: string | null;
  readonly appId: string | null;
  readonly name: string | null;
  readonly numbers: readonly string[];
  readonly version: string | null;
  /**
   * `NOT_IN_SARVAM`: a clinic's record names it and Sarvam's list does not. `UNKNOWN`: Sarvam was
   * not asked, or answered with a word we do not know.
   */
  readonly state: 'ACTIVE' | 'PAUSED' | 'UNKNOWN' | 'NOT_IN_SARVAM';
  /** Null for an agent no clinic is recorded against. */
  readonly clinic: {
    readonly id: string;
    readonly name: string;
    readonly recordedVersion: string | null;
    readonly recordedNumber: string | null;
    readonly toolSecretSet: boolean;
    readonly lastCallAt: string | null;
  } | null;
};

export type PlatformAgents = {
  readonly items: readonly PlatformAgent[];
  /** Why Sarvam could not be asked. The items are then our own records alone. */
  readonly problem: 'NOT_CONFIGURED' | 'UNREACHABLE' | null;
};

/** Somebody who can sign in to the admin console (D-050). */
export type TeamMemberView = {
  readonly userId: string;
  readonly fullName: string;
  readonly email: string;
  readonly role: TeamRole;
  /** An internal admin's sections. Empty for a super admin, who may do everything. */
  readonly grants: AdminGrants;
  /** False once their access is removed. They stay listed, because the activity names them. */
  readonly active: boolean;
  readonly addedAt: string;
  readonly lastSignInAt: string | null;
};

/** A sign-in that was just made, or given a new password, and how the person was told. */
export type HandedOverSignIn = {
  readonly userId: string;
  readonly fullName: string;
  readonly email: string;
  readonly delivery: 'EMAILED' | 'NOT_CONFIGURED' | 'FAILED';
  /** Null once it has been emailed. Otherwise answered with once, and cannot be repeated. */
  readonly temporaryPassword: string | null;
};
