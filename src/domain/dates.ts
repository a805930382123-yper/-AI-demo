export const dayMs = 86_400_000;

export function simulationDay(time: number) {
  return new Date(time + 8 * 3_600_000).toISOString().slice(0, 10);
}

export function historicalWindow(now: number) {
  const today = simulationDay(now);
  const firstDay = new Date(Date.parse(today) - 28 * dayMs).toISOString().slice(0, 10);
  return { today, firstDay };
}

// Holiday periods used by the 2026 simulation. The lead time is in calendar days.
const demoHolidays = [
  { name: '元旦', start: '2026-01-01', end: '2026-01-03' },
  { name: '春节', start: '2026-02-15', end: '2026-02-23', leadDays: 14 },
  { name: '清明', start: '2026-04-04', end: '2026-04-06' },
  { name: '五一', start: '2026-05-01', end: '2026-05-05' },
  { name: '端午', start: '2026-06-19', end: '2026-06-21' },
  { name: '中秋', start: '2026-09-25', end: '2026-09-27' },
  { name: '国庆', start: '2026-10-01', end: '2026-10-07' },
];

export function resolveUpcomingHoliday(now: number, holidays = demoHolidays) {
  const today = Date.parse(simulationDay(now));
  return holidays.find(({ start, end, leadDays = 7 }) =>
    today >= Date.parse(start) - leadDays * dayMs && today <= Date.parse(end));
}

export function holidayStockLabel(now: number) {
  return `${resolveUpcomingHoliday(now)?.name ?? '节日'}备货`;
}
