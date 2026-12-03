import { describe, expect, it } from 'vitest';
import { changesBetween, totalDifference } from './ChargesHistory';

/** What a correction changed, in words (D-033). Amounts are paise; the words show rupees. */

const ECG = '0199ff00-0000-7000-8000-0000000000e1';
const MEDICINE = '0199ff00-0000-7000-8000-0000000000e2';
const XRAY = '0199ff00-0000-7000-8000-0000000000e3';

/** The words alone, which is what a reader sees beside each icon. */
const labels = (...args: Parameters<typeof changesBetween>): readonly string[] =>
  changesBetween(...args).map((change) => change.label);

const bill = (
  paymentMode: 'CASH' | 'UPI' | 'CARD' | null,
  lines: readonly (readonly [string, string, number])[],
) => ({
  paymentMode,
  totalMinor: lines.reduce((sum, [, , amount]) => sum + amount, 0),
  lines: lines.map(([serviceId, name, amountMinor]) => ({ serviceId, name, amountMinor })),
});

describe('changesBetween', () => {
  it('names a line added, a line removed and an amount changed', () => {
    expect(
      labels(
        bill('UPI', [
          [ECG, 'ECG', 30_000],
          [MEDICINE, 'Medicine', 10_000],
        ]),
        bill('UPI', [
          [MEDICINE, 'Medicine', 15_000],
          [XRAY, 'X-ray', 20_000],
        ]),
      ),
    ).toEqual(['Added X-ray ₹200', 'Removed ECG ₹300', 'Medicine ₹100 → ₹150']);
  });

  it('pairs a service charged twice line by line', () => {
    expect(
      labels(
        bill('CASH', [
          [MEDICINE, 'Medicine', 10_000],
          [MEDICINE, 'Medicine', 5_000],
        ]),
        bill('CASH', [[MEDICINE, 'Medicine', 10_000]]),
      ),
    ).toEqual(['Removed Medicine ₹50']);
  });

  it('names a change of payment mode, and a bill cleared to nothing', () => {
    expect(labels(bill('CASH', [[ECG, 'ECG', 30_000]]), bill(null, []))).toEqual([
      'Removed ECG ₹300',
      'Paid by Cash → not recorded',
    ]);
  });

  it('names nothing when only the order changed', () => {
    const lines = [
      [ECG, 'ECG', 30_000],
      [MEDICINE, 'Medicine', 10_000],
    ] as const;

    expect(labels(bill('UPI', lines), bill('UPI', [...lines].reverse()))).toEqual([]);
  });
});

describe('changesBetween kinds', () => {
  it('marks each change with its kind, for its icon', () => {
    expect(
      changesBetween(
        bill('CASH', [[ECG, 'ECG', 30_000]]),
        bill('UPI', [[MEDICINE, 'Medicine', 10_000]]),
      ).map((change) => change.kind),
    ).toEqual(['added', 'removed', 'payment']);
  });
});

describe('totalDifference', () => {
  it('signs a rise and a fall, and says when the total did not move', () => {
    expect(totalDifference(50_000, 62_000)).toBe('+₹120');
    expect(totalDifference(75_000, 50_000)).toBe('−₹250');
    expect(totalDifference(50_000, 50_000)).toBe('No change');
  });
});
