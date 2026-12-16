import type { ChangeRow } from './change-history.repository.js';

/**
 * Sets the dashboard saves by replacing them (D-044, amended 2026-12-16).
 *
 * A doctor's hours, the clinic's hours, a doctor's services, a visit's charges, the clinic's
 * questions and its phone numbers are saved by deleting the old rows and writing new ones in
 * one transaction. Read row by row, moving one doctor's Monday looked like five rows added.
 * This compares the rows a save removed with the rows it wrote and words only what changed:
 * `Monday: 9:00 am to 1:00 pm → 10:00 am to 2:00 pm`, or `Added: ECG`.
 *
 * Pure, so it is tested without a database. Names come in as a lookup.
 */

type Values = Readonly<Record<string, unknown>>;

export type SetChange = {
  readonly field: string;
  readonly before: string | null;
  readonly after: string | null;
};

export type NameOf = (kind: 'doctor' | 'service' | 'appointment', id: string) => string | null;

type Shape = {
  /** The column naming whose set this is, or null when the set is the clinic's own. */
  readonly owner: 'doctor_id' | 'appointment_id' | null;
  /** By weekday (hours), or one list of items (services, charges, questions, numbers). */
  readonly by: 'weekday' | 'item';
  readonly line: (values: Values, nameOf: NameOf) => string;
};

const WEEKDAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const minutes = (value: unknown): number => (typeof value === 'number' ? value : 0);

/** `570` reads `9:30 am`. */
export const timeOfDay = (minute: number): string => {
  const hours = Math.floor(minute / 60) % 24;
  const suffix = hours < 12 ? 'am' : 'pm';
  const twelve = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(twelve)}:${String(minute % 60).padStart(2, '0')} ${suffix}`;
};

const range = (start: unknown, end: unknown): string =>
  `${timeOfDay(minutes(start))} to ${timeOfDay(minutes(end))}`;

const rupees = (minor: unknown): string => {
  const amount = minutes(minor) / 100;
  return `₹${Number.isInteger(amount) ? String(amount) : amount.toFixed(2)}`;
};

export const SET_SHAPES: Readonly<Record<string, Shape>> = {
  doctor_working_hours: {
    owner: 'doctor_id',
    by: 'weekday',
    line: (values) => range(values['start_at_minute'], values['end_at_minute']),
  },
  clinic_hours: {
    owner: null,
    by: 'weekday',
    line: (values) => range(values['opens_at_minute'], values['closes_at_minute']),
  },
  doctor_services: {
    owner: 'doctor_id',
    by: 'item',
    line: (values, nameOf) => {
      const id = text(values['service_id']);
      return nameOf('service', id) ?? 'A service no longer offered';
    },
  },
  visit_charges: {
    owner: 'appointment_id',
    by: 'item',
    line: (values) => `${text(values['name'])} ${rupees(values['amount_minor'])}`,
  },
  clinic_faqs: { owner: null, by: 'item', line: (values) => text(values['question']) },
  phone_numbers: { owner: null, by: 'item', line: (values) => text(values['e164']) },
};

/** The set a group of rows belongs to: its table and its owner (a doctor, a visit). */
export const setKeyOf = (row: ChangeRow): string | null => {
  const shape = SET_SHAPES[row.table_name];
  if (shape === undefined) {
    return null;
  }
  const values = row.new_values ?? row.old_values ?? {};
  return `${row.table_name}|${shape.owner === null ? '' : text(values[shape.owner])}`;
};

/** The id of the set's owner, for its name on the entry. */
export const ownerOf = (
  rows: readonly ChangeRow[],
): { kind: 'doctor' | 'appointment'; id: string } | null => {
  const first = rows[0];
  const owner = first === undefined ? null : SET_SHAPES[first.table_name]?.owner;
  if (first === undefined || owner === undefined || owner === null) {
    return null;
  }
  const id = text((first.new_values ?? first.old_values ?? {})[owner]);
  return id === '' ? null : { kind: owner === 'doctor_id' ? 'doctor' : 'appointment', id };
};

const sidesOf = (rows: readonly ChangeRow[]) => ({
  before: rows.filter((row) => row.operation !== 'INSERT').map((row) => row.old_values ?? {}),
  after: rows.filter((row) => row.operation !== 'DELETE').map((row) => row.new_values ?? {}),
});

const byWeekday = (rows: readonly Values[], shape: Shape, nameOf: NameOf): Map<string, string> => {
  const days = new Map<string, string[]>();
  for (const values of rows) {
    const day = text(values['weekday']);
    days.set(day, [...(days.get(day) ?? []), shape.line(values, nameOf)]);
  }
  return new Map([...days].map(([day, lines]) => [day, lines.toSorted().join(', ')]));
};

/**
 * What one save changed in one set. Empty when the save wrote back what was there, so a
 * save that changed nothing leaves no entry.
 */
export const compareSet = (rows: readonly ChangeRow[], nameOf: NameOf): SetChange[] => {
  const first = rows[0];
  const shape = first === undefined ? undefined : SET_SHAPES[first.table_name];
  if (shape === undefined) {
    return [];
  }

  const { before, after } = sidesOf(rows);

  if (shape.by === 'weekday') {
    const was = byWeekday(before, shape, nameOf);
    const now = byWeekday(after, shape, nameOf);
    return WEEKDAYS.filter((day) => was.get(day) !== now.get(day)).map((day) => ({
      field: day.toLowerCase(),
      before: was.get(day) ?? 'Not working',
      after: now.get(day) ?? 'Not working',
    }));
  }

  const was = before.map((values) => shape.line(values, nameOf));
  const now = after.map((values) => shape.line(values, nameOf));
  const removed = was.filter((line) => !now.includes(line));
  const added = now.filter((line) => !was.includes(line));

  return [
    ...(removed.length === 0
      ? []
      : [{ field: 'removed', before: removed.join(', '), after: null }]),
    ...(added.length === 0 ? [] : [{ field: 'added', before: null, after: added.join(', ') }]),
  ];
};

/** Added when the save only wrote rows, removed when it only deleted, otherwise a change. */
export const setOperation = (rows: readonly ChangeRow[]): ChangeRow['operation'] =>
  rows.every((row) => row.operation === 'INSERT')
    ? 'INSERT'
    : rows.every((row) => row.operation === 'DELETE')
      ? 'DELETE'
      : 'UPDATE';
