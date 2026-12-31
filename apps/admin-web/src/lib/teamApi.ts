import { PLATFORM_PATHS, type TeamMemberView, type TemporaryPassword } from '@clinicai/api-client';
import type { NewTeamMemberInput, TeamMemberChangeInput } from '@clinicai/shared';
import { useAppDispatch } from '../app/hooks';
import { api } from './api';

/** The ClinicAI team: who signs in to this console, and what each may do. A super admin's only. */
const teamEndpoints = api.injectEndpoints({
  endpoints: (build) => ({
    team: build.query<{ readonly items: readonly TeamMemberView[] }, void>({
      query: () => ({ path: PLATFORM_PATHS.team }),
      providesTags: ['Team'],
    }),
    changeTeamMember: build.mutation<
      void,
      { readonly userId: string; readonly change: TeamMemberChangeInput }
    >({
      query: ({ userId, change }) => ({
        path: `${PLATFORM_PATHS.team}/${userId}`,
        method: 'PATCH',
        body: change,
      }),
      invalidatesTags: ['Team'],
    }),
    addTeamMember: build.mutation<TemporaryPassword, NewTeamMemberInput>({
      query: (body) => ({ path: PLATFORM_PATHS.team, method: 'POST', body }),
      invalidatesTags: ['Team'],
    }),
    resetTeamPassword: build.mutation<TemporaryPassword, string>({
      query: (userId) => ({ path: `${PLATFORM_PATHS.team}/${userId}/password`, method: 'POST' }),
      invalidatesTags: ['Team'],
    }),
  }),
});

export const { useTeamQuery, useChangeTeamMemberMutation } = teamEndpoints;

/**
 * The two calls that answer with a password.
 *
 * NOT HOOKS, and `track: false`, because a mutation hook keeps its answer in the store. The
 * password goes to the caller, who shows it once, and is held nowhere else (D-003).
 */
export const useTeamPasswords = (): {
  readonly add: (input: NewTeamMemberInput) => Promise<TemporaryPassword>;
  readonly reset: (userId: string) => Promise<TemporaryPassword>;
} => {
  const dispatch = useAppDispatch();
  const { addTeamMember, resetTeamPassword } = teamEndpoints.endpoints;

  return {
    add: (input) => dispatch(addTeamMember.initiate(input, { track: false })).unwrap(),
    reset: (userId) => dispatch(resetTeamPassword.initiate(userId, { track: false })).unwrap(),
  };
};
