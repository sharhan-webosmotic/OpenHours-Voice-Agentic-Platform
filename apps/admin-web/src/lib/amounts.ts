/** `₹1,200`, or `Not set`. Money is held in paise everywhere else. */
export const rupeesText = (minorUnits: number | null): string =>
  minorUnits === null
    ? 'Not set'
    : new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: minorUnits % 100 === 0 ? 0 : 2,
      }).format(minorUnits / 100);

/** `30 min`, or `1 hr 30 min`. */
export const durationText = (minutes: number): string => {
  if (minutes < 60) {
    return `${String(minutes)} min`;
  }
  const rest = minutes % 60;
  return `${String(Math.floor(minutes / 60))} hr${rest === 0 ? '' : ` ${String(rest)} min`}`;
};
