import { describe, expect, it } from 'vitest';
import type { ChangeRow } from './change-history.repository.js';
import { compareSet, setKeyOf, setOperation, timeOfDay } from './change-sets.js';

const row = (
  operation: ChangeRow['operation'],
  table: string,
  values: Record<string, unknown>,
): ChangeRow => ({
  id: 1n,
  changed_at: new Date('2026-12-16T08:00:00Z'),
  transaction_id: 7n,
  table_name: table,
  row_id: null,
  operation,
  changed_fields: [],
  old_values: operation === 'INSERT' ? null : values,
  new_values: operation === 'DELETE' ? null : values,
  actor_kind: 'USER',
  actor_user_id: null,
  actor_role: null,
  actor_device_id: null,
  ip_address: null,
  user_agent: null,
});

const hours = (operation: ChangeRow['operation'], weekday: string, start: number, end: number) =>
  row(operation, 'doctor_working_hours', {
    doctor_id: 'doc-1',
    weekday,
    start_at_minute: start,
    end_at_minute: end,
  });

const noNames = () => null;

describe('comparing a replaced set', () => {
  it('words a minute of the day', () => {
    expect(timeOfDay(0)).toBe('12:00 am');
    expect(timeOfDay(570)).toBe('9:30 am');
    expect(timeOfDay(13 * 60)).toBe('1:00 pm');
  });

  it('keeps only the days that moved', () => {
    const rows = [
      hours('DELETE', 'MONDAY', 540, 780),
      hours('DELETE', 'TUESDAY', 540, 780),
      hours('INSERT', 'MONDAY', 600, 840),
      hours('INSERT', 'TUESDAY', 540, 780),
    ];

    expect(compareSet(rows, noNames)).toEqual([
      { field: 'monday', before: '9:00 am to 1:00 pm', after: '10:00 am to 2:00 pm' },
    ]);
    expect(setOperation(rows)).toBe('UPDATE');
  });

  it('says a day was not worked before or after', () => {
    expect(setOperation([hours('DELETE', 'FRIDAY', 540, 780)])).toBe('DELETE');
    expect(compareSet([hours('INSERT', 'FRIDAY', 540, 780)], noNames)).toEqual([
      { field: 'friday', before: 'Not working', after: '9:00 am to 1:00 pm' },
    ]);
  });

  it('returns nothing when a save wrote back the same set', () => {
    expect(
      compareSet(
        [hours('DELETE', 'MONDAY', 540, 780), hours('INSERT', 'MONDAY', 540, 780)],
        noNames,
      ),
    ).toEqual([]);
  });

  it('lists items added and removed, by name', () => {
    const names = (_kind: string, id: string) => ({ s1: 'Consultation', s2: 'ECG' })[id] ?? null;
    const service = (operation: ChangeRow['operation'], id: string) =>
      row(operation, 'doctor_services', { doctor_id: 'doc-1', service_id: id });

    expect(compareSet([service('DELETE', 's1'), service('INSERT', 's2')], names)).toEqual([
      { field: 'removed', before: 'Consultation', after: null },
      { field: 'added', before: null, after: 'ECG' },
    ]);
  });

  it('keeps one doctor apart from another, and leaves other tables alone', () => {
    expect(setKeyOf(hours('INSERT', 'MONDAY', 540, 780))).toBe('doctor_working_hours|doc-1');
    expect(setKeyOf(row('INSERT', 'patients', {}))).toBeNull();
  });
});
