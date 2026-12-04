import { describe, expect, it } from 'vitest';
import { sortByTraffic, takeTopByTraffic } from '../src/lib/gscRanking.js';

describe('gsc traffic ranking', () => {
  it('sorts by clicks desc, impressions desc, position asc', () => {
    const rows = [
      { query: 'z-low', clicks: 1, impressions: 1, position: 1 },
      { query: 'at home eye test', clicks: 5, impressions: 263, position: 12 },
      { query: 'mid', clicks: 5, impressions: 100, position: 8 },
      { query: 'alpha', clicks: 10, impressions: 50, position: 3 },
    ];
    const sorted = sortByTraffic(rows);
    expect(sorted.map((r) => r.query)).toEqual([
      'alpha',
      'at home eye test',
      'mid',
      'z-low',
    ]);
  });

  it('applies limit after sorting', () => {
    const rows = [
      { query: 'a', clicks: 1, impressions: 100, position: 5 },
      { query: 'b', clicks: 50, impressions: 10, position: 5 },
    ];
    const top = takeTopByTraffic(rows, 1);
    expect(top).toHaveLength(1);
    expect(top[0].query).toBe('b');
  });
});
