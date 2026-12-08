import type { ReportDocument, ReportGroup } from '@clinicai/api-client';

/**
 * One page's rows cut into the runs that share a group, so each run is its own `<tbody>` under
 * its heading. The groups come from the API, in the rows' order (the appointments report's
 * doctors); this only finds where each page's rows fall in them. A report with no groups is one
 * run with no heading.
 *
 * `continued` is true when the run's group began on an earlier page, so its heading says so
 * rather than reading as a new group.
 */
export type Segment = {
  readonly group: ReportGroup | undefined;
  readonly continued: boolean;
  /** The first row's index in the whole report, not the page. */
  readonly start: number;
  readonly rows: readonly Readonly<Record<string, string>>[];
};

export const pageSegments = (
  report: ReportDocument,
  pageStart: number,
  pageRows: readonly Readonly<Record<string, string>>[],
): readonly Segment[] => {
  const groupOf = (report.groups ?? []).flatMap((group, index) =>
    Array.from({ length: group.rowCount }, () => index),
  );

  const segments: {
    group: ReportGroup | undefined;
    continued: boolean;
    start: number;
    rows: Readonly<Record<string, string>>[];
  }[] = [];
  let current: number | undefined;

  pageRows.forEach((row, offset) => {
    const index = pageStart + offset;
    const groupIndex = groupOf[index];
    const last = segments.at(-1);
    if (last === undefined || groupIndex !== current) {
      segments.push({
        group: groupIndex === undefined ? undefined : report.groups?.[groupIndex],
        continued: groupIndex !== undefined && groupOf[index - 1] === groupIndex,
        start: index,
        rows: [row],
      });
      current = groupIndex;
    } else {
      last.rows.push(row);
    }
  });

  return segments;
};

/** A group's heading row across the table: the doctor, and how many appointments are theirs. */
export const GroupHeading = ({
  group,
  continued,
  span,
}: {
  readonly group: ReportGroup;
  readonly continued: boolean;
  readonly span: number;
}) => (
  <tr className="max-md:block">
    <th
      colSpan={span}
      scope="rowgroup"
      className="border-border-chrome/70 border-b bg-accent-surface px-3 py-2 text-left font-bold text-accent text-xs max-md:block max-md:px-4"
    >
      {group.label}
      <span className="ml-2 font-normal text-muted">
        {group.detail}
        {continued ? ', continued' : ''}
      </span>
    </th>
  </tr>
);
