import { PLATFORM_PATHS } from '@clinicai/api-client';
import {
  allowsAdmin,
  type AdminAction,
  type AdminGrants,
  type AdminSection,
} from '@clinicai/shared';
import { useRole } from '../app/AuthProvider';
import { api } from './api';

const accessEndpoints = api.injectEndpoints({
  endpoints: (build) => ({
    myPermissions: build.query<{ readonly grants: AdminGrants }, void>({
      query: () => ({ path: PLATFORM_PATHS.myPermissions }),
    }),
  }),
});

/** How old the answer may be when a page opens, in seconds, before it is asked for again. */
const FRESH_FOR = 30;

export type Allows = (section: AdminSection, action: AdminAction) => boolean;

export type Access = {
  /** `loading` and `failed` happen only to an internal admin, whose sections have to be read. */
  readonly status: 'loading' | 'failed' | 'ready';
  readonly allows: Allows;
  readonly retry: () => void;
};

/**
 * What the signed-in person may do, section by section (D-050).
 *
 * COSMETIC ONLY. This decides whether to render a control, never whether an action is allowed:
 * the API checks the same sections in its service layer, and that is the control (root CLAUDE.md
 * rule 3). A reviewer should be able to delete every call to this hook and find the product still
 * secure, only uglier.
 *
 * Denies while booting, loading or signed out, which is the safe direction: a control that
 * flashes into view before the answer is known is a control someone will click.
 */
export const useAccess = (): Access => {
  const role = useRole();
  const { data, isError, refetch } = accessEndpoints.useMyPermissionsQuery(undefined, {
    skip: role !== 'INTERNAL_ADMIN',
    refetchOnMountOrArgChange: FRESH_FOR,
  });

  return {
    status:
      role !== 'INTERNAL_ADMIN' || data !== undefined ? 'ready' : isError ? 'failed' : 'loading',
    allows: (section, action) =>
      role !== undefined && allowsAdmin(role, data?.grants ?? {}, section, action),
    retry: () => {
      void refetch();
    },
  };
};

export const useAllows = (): Allows => useAccess().allows;

export const useCan = (section: AdminSection, action: AdminAction): boolean =>
  useAllows()(section, action);

/** The three changes a section can offer, for one that offers them apart. */
export type Rights = {
  readonly add: boolean;
  readonly change: boolean;
  readonly remove: boolean;
  readonly any: boolean;
};

export const useRights = (section: AdminSection): Rights => {
  const allows = useAllows();
  const add = allows(section, 'write');
  const change = allows(section, 'update');
  const remove = allows(section, 'delete');

  return { add, change, remove, any: add || change || remove };
};
