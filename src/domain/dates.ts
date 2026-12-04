export const dayMs = 86_400_000;

export function simulationDay(time: number) {
  return new Date(time + 8 * 3_600_000).toISOString().slice(0, 10);
}

export function historicalWindow(now: number) {
  const today = simulationDay(now);
  const firstDay = new Date(Date.parse(today) - 28 * dayMs).toISOString().slice(0, 10);
  return { today, firstDay };
}
