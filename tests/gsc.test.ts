import { describe, expect, it, vi } from 'vitest';
import {
  gscComparePeriods,
  gscInspectUrl,
  gscPagePerformance,
  gscTopQueries,
} from '../src/services/gsc.js';
import type { GoogleClients } from '../src/services/googleAuth.js';

function mockClients(rowsByCall: unknown[][]): GoogleClients {
  const query = vi.fn();
  rowsByCall.forEach((rows) => {
    query.mockResolvedValueOnce({ data: { rows } });
  });
  return {
    searchconsole: {
      searchanalytics: { query },
      urlInspection: {
        index: {
          inspect: vi.fn().mockResolvedValue({
            data: {
              inspectionResult: {
                indexStatusResult: {
                  verdict: 'PASS',
                  coverageState: 'Submitted and indexed',
                },
              },
            },
          }),
        },
      },
    },
  } as unknown as GoogleClients;
}

describe('gsc_top_queries', () => {
  it('fetches all rows, sorts by traffic, then applies limit', async () => {
    const clients = mockClients([
      [
        { keys: ['zzz'], clicks: 1, impressions: 1, ctr: 1, position: 1 },
        { keys: ['at home eye test'], clicks: 5, impressions: 263, ctr: 0.02, position: 12 },
        { keys: ['alpha winner'], clicks: 50, impressions: 100, ctr: 0.5, position: 3 },
      ],
    ]);
    const result = await gscTopQueries(clients, 'https://example.com/', 28, 2);
    expect(result).toHaveLength(2);
    expect(result[0].query).toBe('alpha winner');
    expect(result[1].query).toBe('at home eye test');
    const call = vi.mocked(clients.searchconsole.searchanalytics.query).mock.calls[0][0];
    expect(call.requestBody.rowLimit).toBe(25000);
  });
});

describe('gsc_page_performance', () => {
  it('sorts pages by traffic before limiting', async () => {
    const clients = mockClients([
      [
        { keys: ['https://example.com/a'], clicks: 1, impressions: 5, ctr: 0.1, position: 8 },
        { keys: ['https://example.com/b'], clicks: 40, impressions: 200, ctr: 0.2, position: 4 },
      ],
    ]);
    const result = await gscPagePerformance(clients, 'https://example.com/', 7, 1);
    expect(result).toHaveLength(1);
    expect(result[0].page).toContain('/b');
  });
});

describe('gsc_compare_periods', () => {
  it('returns position winners separate from impression-only movers', async () => {
    const clients = mockClients([
      [{ keys: ['up'], clicks: 20, impressions: 100, ctr: 0.2, position: 4 }],
      [{ keys: ['up'], clicks: 5, impressions: 80, ctr: 0.06, position: 8 }],
    ]);
    const result = await gscComparePeriods(clients, 'https://example.com/', 28);
    expect(result.positionWinners[0].query).toBe('up');
    expect(result.positionWinners[0].clicksDelta).toBe(15);
    expect(result.positionLosers.find((l) => l.query === 'up')).toBeUndefined();
    expect(result.impressionGainers.some((m) => m.query === 'up')).toBe(true);
  });
});

describe('gsc_inspect_url', () => {
  it('returns inspection fields', async () => {
    const clients = mockClients([]);
    const result = await gscInspectUrl(clients, 'https://example.com/', 'https://example.com/');
    expect(result.verdict).toBe('PASS');
    expect(result.referringUrls).toBeUndefined();
  });
});
