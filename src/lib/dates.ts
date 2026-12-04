export function formatGscDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function dateRangeEndingToday(days: number): { start: string; end: string } {
  const end = new Date();
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { start: formatGscDate(start), end: formatGscDate(end) };
}

export function previousPeriodRange(days: number): { start: string; end: string } {
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - days);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { start: formatGscDate(start), end: formatGscDate(end) };
}
