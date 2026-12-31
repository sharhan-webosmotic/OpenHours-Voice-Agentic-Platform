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
 * What one internal admin may do: a table for each group, with a row for each section and a switch
 * for each action. The switch on a heading is all of them under it. The groups stand in two columns
 * where there is room, so that all of them are on one screen.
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
    <div className="@container flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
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
      </div>

      <div className="@4xl:columns-2 @4xl:gap-5">
        {ADMIN_GROUPS.map((group) => (
          <div
            key={group}
            className="relative mb-4 break-inside-avoid overflow-hidden rounded-xl border border-border-chrome"
          >
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">{`Permissions for ${group}`}</caption>
              <thead>
                <tr className="border-border-chrome border-b bg-surface-muted @max-lg:grid @max-lg:grid-cols-4">
                  <th
                    scope="col"
                    className="px-4 py-1 text-left font-semibold text-default @max-lg:col-span-4"
                  >
                    <span className="flex flex-wrap items-center justify-between gap-x-3">
                      {group}
                      <label className="inline-flex min-h-9 touch:min-h-10 cursor-pointer items-center gap-2.5 whitespace-nowrap font-semibold text-muted text-xs">
                        <span aria-hidden="true">Allow all</span>
                        <Toggle
                          aria-label={`Allow all of ${group}`}
                          checked={hasWholeGroup(grants, group)}
                          onChange={(event) => {
                            onChange(setAdminGroup(grants, group, event.target.checked));
                          }}
                        />
                      </label>
                    </span>
                  </th>
                  {ADMIN_ACTIONS.map((action) => (
                    <th
                      key={action}
                      scope="col"
                      className="w-14 text-center font-semibold text-muted text-xs @max-lg:w-auto @max-lg:pb-1.5"
                    >
                      {ACTION_WORDS[action]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ADMIN_AREA_KEYS.filter((area) => ADMIN_AREAS[area].group === group).map((area) => {
                  const { label } = ADMIN_AREAS[area];
                  const note = noteOf(area);

                  return (
                    <tr
                      key={area}
                      className="border-border-chrome border-b last:border-b-0 @max-lg:grid @max-lg:grid-cols-4"
                    >
                      <th
                        scope="row"
                        className="px-4 py-1.5 text-left font-normal @max-lg:col-span-4 @max-lg:pb-0"
                      >
                        <span className="block font-semibold text-default">{label}</span>
                        {note !== undefined && (
                          <span className="block text-muted text-xs">{note}</span>
                        )}
                      </th>
                      {ADMIN_ACTIONS.map((action) => {
                        const held = grants[area]?.includes(action) ?? false;
                        const locked =
                          area === 'clinics' && action === 'read' && held && listNeeded;

                        return (
                          <td key={action} className="p-0 text-center">
                            {areaAllows(area, action) ? (
                              <label
                                className="inline-grid size-9 touch:size-11 cursor-pointer place-items-center has-disabled:cursor-not-allowed"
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
            </table>
          </div>
        ))}
      </div>
    </div>
  );
};
