const timeZone = 'Asia/Shanghai';
const dayMilliseconds = 24 * 60 * 60 * 1000;
const dateDisplay = new Intl.DateTimeFormat('sv-SE', { timeZone });
const clockDisplay = new Intl.DateTimeFormat('sv-SE', {
  timeZone, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
});

export function businessDate(iso: string): string {
  return dateDisplay.format(new Date(iso));
}

export function formatClock(iso: string): string {
  return clockDisplay.format(new Date(iso));
}

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * dayMilliseconds).toISOString();
}

export function parseTime(value: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{3})?)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return null;
  const day = Date.parse(match[1]);
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== match[1]) return null;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? new Date(milliseconds).toISOString() : null;
}
