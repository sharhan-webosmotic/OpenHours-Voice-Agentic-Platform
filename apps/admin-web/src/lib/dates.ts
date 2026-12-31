/** `12 Dec 2026, 4:30 pm`, in the reader's own time zone unless a clinic's is given. */
export const dateTimeText = (iso: string, timeZone?: string): string =>
  new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone });

/** `12 Dec 2026`, as above. */
export const dateText = (iso: string, timeZone?: string): string =>
  new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone });

/** `4 minutes ago`, for something recent enough that the exact time matters less. */
export const agoText = (iso: string, now = Date.now()): string => {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));

  if (minutes < 1) {
    return 'just now';
  }
  const relative = new Intl.RelativeTimeFormat('en-IN', { numeric: 'auto' });
  if (minutes < 60) {
    return relative.format(-minutes, 'minute');
  }
  if (minutes < 24 * 60) {
    return relative.format(-Math.round(minutes / 60), 'hour');
  }
  return relative.format(-Math.round(minutes / (24 * 60)), 'day');
};
