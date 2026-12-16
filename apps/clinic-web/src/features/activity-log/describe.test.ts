import { describe, expect, it } from 'vitest';
import type { ChangeEntry } from '@clinicai/api-client';
import { actorLabel, deviceOf, fieldLabel, formatValue, ipLabel, sectionLabel } from './describe';

const TZ = 'Asia/Kolkata';

const actor = (overrides: Partial<ChangeEntry['actor']>): ChangeEntry['actor'] => ({
  kind: 'USER',
  userId: null,
  name: null,
  email: null,
  role: null,
  deviceLabel: null,
  ...overrides,
});

describe('wording the Activity log', () => {
  it('names a section, and words one it does not know', () => {
    expect(sectionLabel('patients')).toBe('Patient');
    expect(sectionLabel('clinic_booking_policies')).toBe('Booking preferences');
    expect(sectionLabel('something_new')).toBe('Something new');
  });

  it('names a field the way a person would', () => {
    expect(fieldLabel('full_name')).toBe('Name');
    expect(fieldLabel('sex')).toBe('Gender');
    expect(fieldLabel('doctor_id')).toBe('Doctor');
    expect(fieldLabel('fee_minor')).toBe('Fee');
    expect(fieldLabel('completed_at')).toBe('Completed');
    expect(fieldLabel('start_at_minute')).toBe('Starts');
    expect(fieldLabel('weekday')).toBe('Day');
  });

  it('words each kind of value', () => {
    expect(formatValue('notes', null, TZ)).toBe('Empty');
    expect(formatValue('notes', '', TZ)).toBe('Empty');
    expect(formatValue('password_hash', '<hidden>', TZ)).toBe('Hidden');
    expect(formatValue('enabled', true, TZ)).toBe('Yes');
    expect(formatValue('fee_minor', 50000, TZ)).toBe('₹500');
    expect(formatValue('phone', '+919812300771', TZ)).toBe('+91 98123 00771');
    expect(formatValue('status', 'NO_SHOW', TZ)).toBe('No show');
    expect(formatValue('days_mask', 0b0000101, TZ)).toBe('Mon, Wed');
    expect(formatValue('start_minute', 570, TZ)).toBe('9:30 am');
    // 06:30Z is noon in Kolkata, so the clinic's zone was used.
    expect(formatValue('start_at', '2026-12-16T06:30:00+00:00', TZ)).toMatch(/12:00 pm/i);
  });

  it('says who made a change, including the people who are not the clinic', () => {
    expect(actorLabel(actor({ name: 'Asha Rao', userId: 'u1' }))).toBe('Asha Rao');
    expect(actorLabel(actor({ userId: 'u2' }))).toBe('ClinicAI support');
    expect(actorLabel(actor({ kind: 'VOICE_AGENT' }))).toBe('AI receptionist');
    expect(actorLabel(actor({ kind: 'DEVICE', deviceLabel: 'Front desk' }))).toBe(
      'Clinic phone (Front desk)',
    );
    expect(actorLabel(actor({ kind: 'SYSTEM' }))).toBe('ClinicAI system');
  });

  it('tells two computers apart by browser and system', () => {
    expect(
      deviceOf(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      ),
    ).toBe('Chrome on Windows');
    expect(
      deviceOf(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      ),
    ).toBe('Safari on Mac');
    expect(
      deviceOf(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0',
      ),
    ).toBe('Edge on Windows');
    expect(deviceOf(null)).toBeNull();
  });

  it('words a local address, and keeps a real one', () => {
    expect(ipLabel('::1')).toBe('This computer (local)');
    expect(ipLabel('::ffff:127.0.0.1')).toBe('This computer (local)');
    expect(ipLabel('::ffff:192.0.2.10')).toBe('192.0.2.10');
    expect(ipLabel(null)).toBeNull();
  });
});
