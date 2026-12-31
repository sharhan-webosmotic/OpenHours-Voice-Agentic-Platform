import { TEAM_ROLES, type AdminGrants, type TeamRole } from '@clinicai/shared';
import { SelectField } from '../../components/ui/Input';
import { PermissionTable } from './PermissionTable';
import { TEAM_ROLE_WORDS } from './teamWords';

export type AccessDraft = { readonly role: TeamRole; readonly grants: AdminGrants };

/** A person's role, and for an internal admin the permission table under it. */
export const AccessFields = ({
  draft,
  onChange,
}: {
  readonly draft: AccessDraft;
  readonly onChange: (draft: AccessDraft) => void;
}) => (
  <>
    <div className="w-full sm:max-w-sm">
      <SelectField
        label="Role"
        hint={TEAM_ROLE_WORDS[draft.role].can}
        value={draft.role}
        options={TEAM_ROLES.map((role) => ({ value: role, label: TEAM_ROLE_WORDS[role].name }))}
        onChange={(chosen) => {
          const role = TEAM_ROLES.find((value) => value === chosen) ?? draft.role;
          onChange({ ...draft, role });
        }}
      />
    </div>
    {draft.role === 'INTERNAL_ADMIN' && (
      <PermissionTable
        grants={draft.grants}
        onChange={(grants) => {
          onChange({ ...draft, grants });
        }}
      />
    )}
  </>
);
