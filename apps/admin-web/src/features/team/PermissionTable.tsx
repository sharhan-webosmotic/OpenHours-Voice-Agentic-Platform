import {
  ADMIN_ACTIONS,
  ADMIN_AREAS,
  ADMIN_AREA_KEYS,
  ADMIN_GROUPS,
  EVERY_GRANT,
  READ_ONLY_GRANTS,
  areaAllows,
  clinicsNeeded,
  hasWholeGroup,
  setAdminGrant,
  setAdminGroup,
  type AdminAction,
  type AdminArea,
  type AdminGrants,
} from '@clinicai/shared';
import { Button } from '../../components/ui/Button';
import { Toggle } from '../../components/ui/Toggle';

/**
 * What one internal admin may do: a row for each section and a switch for each action. The switch
 * on a heading is all of them under it.
 *
 * READ COMES WITH EVERY OTHER SWITCH, because a person has to see a section to change it. The rule
 * is in `setAdminGrant`, beside the check the API makes, so the form cannot make what it refuses.
 */

const ACTION_WORDS: Readonly<Record<AdminAction, string>> = {
  read: 'Read',
  write: 'Write',
  update: 'Update',
  delete: 'Delete',
};

const PRESETS: readonly { readonly label: string; readonly grants: AdminGrants }[] = [
  { label: 'Read everything', grants: READ_ONLY_GRANTS },
  { label: 'Allow everything', grants: EVERY_GRANT },
  { label: 'Clear all', grants: {} },
];

const noteOf = (area: AdminArea): string | undefined => {
  const entry = ADMIN_AREAS[area];
  return 'note' in entry ? entry.note : undefined;
};

export const PermissionTable = ({
  grants,
  onChange,
}: {
  readonly grants: AdminGrants;
  readonly onChange: (grants: AdminGrants) => void;
}) => {
  const listNeeded = clinicsNeeded(grants);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {PRESETS.map(({ label, grants: preset }) => (
          <Button
            key={label}
            kind="secondary"
            size="sm"
            onClick={() => {
              onChange(preset);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      <p className="m-0 max-w-prose text-muted text-xs leading-relaxed">
        <strong className="text-default">Read</strong> shows a section.{' '}
        <strong className="text-default">Write</strong> adds something new.{' '}
        <strong className="text-default">Update</strong> changes what is there.{' '}
        <strong className="text-default">Delete</strong> removes it or switches it off. The last
        three turn on Read as well.
      </p>

      <div className="relative rounded-xl border border-border-chrome">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">Permissions for each section</caption>
          <thead>
            <tr className="border-border-chrome border-b">
              <th
                scope="col"
                className="px-4 py-3 text-left font-semibold text-muted text-xs max-sm:px-2"
              >
                Section
              </th>
              {ADMIN_ACTIONS.map((action) => (
                <th
                  key={action}
                  scope="col"
                  className="w-20 py-3 text-center font-semibold text-muted text-xs max-sm:w-10 max-sm:text-[0.6875rem]"
                >
                  {ACTION_WORDS[action]}
                </th>
              ))}
            </tr>
          </thead>
          {ADMIN_GROUPS.map((group) => (
            <tbody key={group}>
              <tr className="border-border-chrome border-b bg-surface-muted">
                <th
                  scope="rowgroup"
                  colSpan={ADMIN_ACTIONS.length - 1}
                  className="px-4 py-1 text-left font-semibold text-default text-xs max-sm:px-2"
                >
                  {group}
                </th>
                <td colSpan={2} className="py-1 pr-4 text-right max-sm:pr-2">
                  <label className="inline-flex min-h-9 cursor-pointer items-center gap-2.5 whitespace-nowrap font-semibold text-muted text-xs">
                    <span aria-hidden="true">Allow all</span>
                    <Toggle
                      aria-label={`Allow all of ${group}`}
                      checked={hasWholeGroup(grants, group)}
                      onChange={(event) => {
                        onChange(setAdminGroup(grants, group, event.target.checked));
                      }}
                    />
                  </label>
                </td>
              </tr>
              {ADMIN_AREA_KEYS.filter((area) => ADMIN_AREAS[area].group === group).map((area) => {
                const { label } = ADMIN_AREAS[area];
                const note = noteOf(area);

                return (
                  <tr key={area} className="border-border-chrome border-b last:border-b-0">
                    <th scope="row" className="px-4 py-2.5 text-left font-normal max-sm:px-2">
                      <span className="block font-semibold text-default">{label}</span>
                      {note !== undefined && (
                        <span className="block text-muted text-xs leading-relaxed">{note}</span>
                      )}
                    </th>
                    {ADMIN_ACTIONS.map((action) => {
                      const held = grants[area]?.includes(action) ?? false;
                      const locked = area === 'clinics' && action === 'read' && held && listNeeded;

                      return (
                        <td key={action} className="p-0 text-center">
                          {areaAllows(area, action) ? (
                            <label
                              className="inline-grid size-11 max-sm:w-10 cursor-pointer place-items-center has-disabled:cursor-not-allowed"
                              title={
                                locked ? 'Needed by the sections that are turned on' : undefined
                              }
                            >
                              <span className="sr-only">{`${label}: ${ACTION_WORDS[action]}`}</span>
                              <Toggle
                                checked={held}
                                disabled={locked}
                                onChange={(event) => {
                                  onChange(
                                    setAdminGrant(grants, area, action, event.target.checked),
                                  );
                                }}
                              />
                            </label>
                          ) : (
                            <span className="sr-only">Not available</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
};
