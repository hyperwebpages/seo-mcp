import { describe, expect, it } from 'vitest';
import {
  compareQueryPeriods,
  DEFAULT_MIN_IMPRESSIONS_EITHER_PERIOD,
  reportClickLosers,
  reportClickWinners,
  type CompareQueryRow,
} from '../src/lib/gscCompare.js';

function row(
  query: string,
  clicks: number,
  impressions: number,
  position: number,
): CompareQueryRow {
  return { query, clicks, impressions, position };
}

describe('gsc compare periods', () => {
  it('uses default min impressions threshold of 10', () => {
    expect(DEFAULT_MIN_IMPRESSIONS_EITHER_PERIOD).toBe(10);
  });

  it('excludes queries below min impressions in either period', () => {
    const current = [row('tiny', 0, 2, 10)];
    const previous = [row('tiny', 0, 1, 10)];
    const result = compareQueryPeriods(current, previous);
    expect(result.positionWinners).toHaveLength(0);
    expect(result.impressionGainers).toHaveLength(0);
  });

  it('sets null position deltas for new and lost queries', () => {
    const current = [row('new-query', 8, 80, 7)];
    const previous = [row('gone', 5, 50, 8)];
    const result = compareQueryPeriods(current, previous);
    const nw = result.newQueries.find((m) => m.query === 'new-query');
    expect(nw?.positionChange).toBe('new');
    expect(nw?.positionDelta).toBeNull();
    expect(nw?.positionsGained).toBeNull();
    const lost = result.impressionLosers.find((m) => m.query === 'gone');
    expect(lost?.positionChange).toBe('lost');
    expect(lost?.positionDelta).toBeNull();
  });

  it('does not treat impression gains as position winners when rank declined (eye test)', () => {
    const current = [row('eye test', 10, 120, 18.6)];
    const previous = [row('eye test', 8, 100, 12.5)];
    const result = compareQueryPeriods(current, previous);
    expect(result.winners.some((w) => w.query === 'eye test')).toBe(false);
    expect(result.positionLosers.some((w) => w.query === 'eye test')).toBe(true);
    expect(result.impressionGainers.some((w) => w.query === 'eye test')).toBe(true);
  });

  it('maps backward-compatible winners/losers to position lists only', () => {
    const current = [row('rank-up', 10, 100, 3)];
    const previous = [row('rank-up', 10, 100, 8)];
    const result = compareQueryPeriods(current, previous);
    expect(result.winners).toEqual(result.positionWinners);
    expect(result.losers).toEqual(result.positionLosers);
    expect(result.winners[0].positionsGained).toBe(5);
  });

  it('report wins and losses exclude zero click change noise', () => {
    const current = [
      row('winner', 20, 200, 4),
      row('flat', 10, 100, 5),
    ];
    const previous = [
      row('winner', 5, 100, 10),
      row('flat', 10, 100, 5),
    ];
    const result = compareQueryPeriods(current, previous);
    const wins = reportClickWinners(result);
    const losses = reportClickLosers(result);
    expect(wins.some((w) => w.query === 'winner')).toBe(true);
    expect(wins.some((w) => w.query === 'flat')).toBe(false);
    expect(losses.some((l) => l.query === 'flat')).toBe(false);
  });

  it('ranks position winners by positions gained', () => {
    const current = [
      row('a', 10, 100, 5),
      row('b', 10, 100, 2),
    ];
    const previous = [
      row('a', 10, 100, 8),
      row('b', 10, 100, 10),
    ];
    const { positionWinners } = compareQueryPeriods(current, previous);
    expect(positionWinners[0].query).toBe('b');
  });
});
