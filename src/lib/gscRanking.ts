export type TrafficRow = {
  clicks: number;
  impressions: number;
  position: number;
};

/** Clicks desc, then impressions desc, then position asc (lower rank is better). */
export function compareTrafficRows(a: TrafficRow, b: TrafficRow): number {
  if (b.clicks !== a.clicks) return b.clicks - a.clicks;
  if (b.impressions !== a.impressions) return b.impressions - a.impressions;
  return a.position - b.position;
}

export function sortByTraffic<T extends TrafficRow>(rows: T[]): T[] {
  return [...rows].sort(compareTrafficRows);
}

export function takeTopByTraffic<T extends TrafficRow>(rows: T[], limit: number): T[] {
  return sortByTraffic(rows).slice(0, limit);
}
