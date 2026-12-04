import { describe, expect, it, vi } from 'vitest';
import type { GoogleClients } from '../src/services/googleAuth.js';
import {
  buildLocalVisibilityFlags,
  extractTownLocationsFromUrls,
  formatPositionChange,
  POSITION_CHANGE_NOTE,
  gscLocalVisibility,
  isAcceptedPageForTown,
  isNearMeQuery,
  isRegionSlug,
  pickBestRankingRow,
  queryMatchesTown,
  queryTotalImpressions,
} from '../src/services/gscLocalVisibility.js';
import { gscQueryPageRowsGbr } from '../src/services/gscQueryPage.js';
import { dateRangeEndingToday, previousPeriodRange } from '../src/lib/dates.js';
import type { GscQueryPageRow } from '../src/services/gscQueryPage.js';

describe('town helpers', () => {
  it('extracts locations from sitemap URLs', () => {
    const towns = extractTownLocationsFromUrls([
      'https://example.com/locations/birmingham/',
      'https://example.com/about/',
      'https://example.com/locations/stourbridge',
    ]);
    expect(towns.map((t) => t.slug)).toEqual(['birmingham', 'stourbridge']);
  });

  it('matches whole-word town names', () => {
    const town = { slug: 'birmingham', name: 'birmingham', pageUrl: 'https://x/locations/birmingham/' };
    expect(queryMatchesTown('optician birmingham', town)).toBe(true);
    expect(queryMatchesTown('birminghamshire', town)).toBe(false);
    expect(isNearMeQuery('opticians near me')).toBe(true);
  });

  it('matches midlands and west midlands only for midlands slug', () => {
    const midlands = { slug: 'midlands', name: 'midlands', pageUrl: 'https://x/locations/midlands/' };
    expect(queryMatchesTown('optician west midlands', midlands)).toBe(true);
    expect(queryMatchesTown('midlands eye test', midlands)).toBe(true);
    expect(queryMatchesTown('uk wide optician', { slug: 'uk-wide', name: 'uk wide', pageUrl: 'https://x/locations/uk-wide/' })).toBe(false);
  });

  it('accepts location slug paths and town slug in path', () => {
    const coventry = { slug: 'coventry', name: 'coventry', pageUrl: 'https://x/locations/coventry/' };
    expect(isAcceptedPageForTown('https://x/locations/coventry/', coventry)).toBe(true);
    expect(isAcceptedPageForTown('https://x/coventry-home-eye-test', coventry)).toBe(true);
    expect(isAcceptedPageForTown('https://x/locations/birmingham/', coventry)).toBe(false);
  });

  it('formats position change in words', () => {
    expect(formatPositionChange(10, 15.9)).toBe('improved 5.9');
    expect(formatPositionChange(18, 14.8)).toBe('declined 3.2');
    expect(formatPositionChange(10, 10.2)).toBe('unchanged');
    expect(formatPositionChange(10, null)).toBe('new');
  });

  it('picks best ranking row by position then impressions', () => {
    const rows: GscQueryPageRow[] = [
      { query: 'q', page: 'https://a/', clicks: 1, impressions: 100, ctr: 0, position: 12 },
      { query: 'q', page: 'https://b/', clicks: 1, impressions: 50, ctr: 0, position: 8 },
      { query: 'q', page: 'https://c/', clicks: 1, impressions: 200, ctr: 0, position: 8 },
    ];
    expect(pickBestRankingRow(rows)?.page).toBe('https://c/');
  });
});

describe('buildLocalVisibilityFlags', () => {
  const coventry = { slug: 'coventry', name: 'coventry', pageUrl: 'https://x/locations/coventry/' };

  it('uses competing pages instead of wrong URL for two accepted Coventry URLs', () => {
    const rows: GscQueryPageRow[] = [
      {
        query: 'home eye test coventry',
        page: 'https://x/locations/coventry/',
        clicks: 1,
        impressions: 30,
        ctr: 0,
        position: 6,
      },
      {
        query: 'home eye test coventry',
        page: 'https://x/coventry-home-eye-test',
        clicks: 2,
        impressions: 40,
        ctr: 0,
        position: 4,
      },
      {
        query: 'home eye test coventry',
        page: 'https://x/about',
        clicks: 0,
        impressions: 8,
        ctr: 0,
        position: 25,
      },
    ];
    const flags = buildLocalVisibilityFlags(rows, [coventry], 5);
    expect(flags.wrongUrl).toHaveLength(0);
    expect(flags.competingPages).toHaveLength(1);
    expect(flags.competingPages[0].line).toContain('Competing pages');
    expect(flags.competingSummaryByTown.get('coventry')?.queryCount).toBe(1);
  });

  it('detects competing pages when row impressions are below minImpressions but query total is not', () => {
    const rows: GscQueryPageRow[] = [
      {
        query: 'opticians coventry',
        page: 'https://x/coventry-home-eye-test',
        clicks: 0,
        impressions: 2,
        ctr: 0,
        position: 4,
      },
      {
        query: 'opticians coventry',
        page: 'https://x/locations/coventry/',
        clicks: 0,
        impressions: 3,
        ctr: 0,
        position: 8,
      },
    ];
    const flags = buildLocalVisibilityFlags(rows, [coventry], 5);
    expect(flags.competingPages).toHaveLength(1);
    expect(queryTotalImpressions(rows)).toBe(5);
  });

  it('home eye test coventry: best is coventry-home-eye-test, competing not wrong URL', () => {
    const rows: GscQueryPageRow[] = [
      {
        query: 'home eye test coventry',
        page: 'https://x/',
        clicks: 1,
        impressions: 6,
        ctr: 0,
        position: 3,
      },
      {
        query: 'home eye test coventry',
        page: 'https://x/coventry-home-eye-test',
        clicks: 0,
        impressions: 2,
        ctr: 0,
        position: 1,
      },
      {
        query: 'home eye test coventry',
        page: 'https://x/locations/coventry/',
        clicks: 0,
        impressions: 4,
        ctr: 0,
        position: 15.8,
      },
    ];
    expect(pickBestRankingRow(rows)?.page).toBe('https://x/coventry-home-eye-test');
    const flags = buildLocalVisibilityFlags(rows, [coventry], 5);
    expect(flags.wrongUrl).toHaveLength(0);
    expect(flags.competingPages).toHaveLength(1);
    expect(flags.competingPages[0].line).toContain('coventry-home-eye-test');
    expect(flags.competingPages[0].line).toContain('2 impr.');
  });

  it('does not raise Wrong URL for region queries on homepage', () => {
    const midlands = { slug: 'midlands', name: 'midlands', pageUrl: 'https://x/locations/midlands/' };
    const rows: GscQueryPageRow[] = [
      {
        query: 'optician west midlands',
        page: 'https://x/',
        clicks: 1,
        impressions: 20,
        ctr: 0,
        position: 4,
      },
      {
        query: 'optician west midlands',
        page: 'https://x/locations/midlands/',
        clicks: 0,
        impressions: 5,
        ctr: 0,
        position: 12,
      },
    ];
    const flags = buildLocalVisibilityFlags(rows, [midlands], 5);
    expect(flags.wrongUrl).toHaveLength(0);
  });

  it('raises one wrong URL flag per query using best-ranking non-accepted page', () => {
    const rows: GscQueryPageRow[] = [
      {
        query: 'optician coventry',
        page: 'https://x/',
        clicks: 1,
        impressions: 50,
        ctr: 0,
        position: 5,
      },
      {
        query: 'optician coventry',
        page: 'https://x/locations/coventry/',
        clicks: 0,
        impressions: 10,
        ctr: 0,
        position: 12,
      },
    ];
    const flags = buildLocalVisibilityFlags(rows, [coventry], 5);
    expect(flags.wrongUrl).toHaveLength(1);
    expect(flags.wrongUrl[0].line).toContain('https://x/');
  });

  it('classifies region slugs', () => {
    expect(isRegionSlug('midlands')).toBe(true);
    expect(isRegionSlug('coventry')).toBe(false);
  });
});

describe('gscQueryPageRowsGbr', () => {
  it('paginates until a short page', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          rows: Array.from({ length: 25000 }, (_, i) => ({
            keys: [`q${i}`, `https://example.com/p${i}`],
            clicks: 1,
            impressions: 10,
            ctr: 0.1,
            position: 5,
          })),
        },
      })
      .mockResolvedValueOnce({
        data: {
          rows: [{ keys: ['last', 'https://example.com/last'], clicks: 1, impressions: 2, ctr: 0.5, position: 3 }],
        },
      });
    const clients = {
      searchconsole: { searchanalytics: { query } },
    } as unknown as GoogleClients;
    const rows = await gscQueryPageRowsGbr(clients, 'sc-domain:example.com', '2026-01-01', '2026-01-28');
    expect(rows).toHaveLength(25001);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][0].requestBody.startRow).toBe(25000);
  });
});

describe('gscLocalVisibility markdown', () => {
  it('renders summary and handles empty GSC data', async () => {
    const query = vi.fn().mockResolvedValue({ data: { rows: [] } });
    const clients = {
      searchconsole: { searchanalytics: { query } },
    } as unknown as GoogleClients;

    const empty = await gscLocalVisibility(clients, {
      days: 28,
      locations: ['birmingham'],
      gscSiteUrl: 'sc-domain:example.com',
      siteOrigin: 'https://example.com',
      fetchFn: vi.fn(),
    });
    expect(empty).toContain('_No Search Console query/page data');

    const curRange = dateRangeEndingToday(28);
    const prevRange = previousPeriodRange(28);
    query.mockImplementation(({ requestBody }: { requestBody: { startDate: string } }) => {
      if (requestBody.startDate === curRange.start) {
        return Promise.resolve({
          data: {
            rows: [
              {
                keys: ['optician birmingham', 'https://www.example.com/locations/birmingham/'],
                clicks: 2,
                impressions: 40,
                ctr: 0.05,
                position: 12,
              },
              {
                keys: ['optician near me', 'https://www.example.com/'],
                clicks: 1,
                impressions: 20,
                ctr: 0.05,
                position: 9,
              },
            ],
          },
        });
      }
      if (requestBody.startDate === prevRange.start) {
        return Promise.resolve({
          data: {
            rows: [
              {
                keys: ['optician birmingham', 'https://www.example.com/locations/birmingham/'],
                clicks: 1,
                impressions: 30,
                ctr: 0.03,
                position: 15,
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: { rows: [] } });
    });

    const md = await gscLocalVisibility(clients, {
      days: 28,
      locations: ['birmingham', 'stourbridge'],
      gscSiteUrl: 'sc-domain:example.com',
      siteOrigin: 'https://example.com',
      fetchFn: vi.fn(),
    });

    expect(md).toContain('## Summary by area');
    expect(md).toContain('| Area |');
    expect(md).toContain('Position change');
    expect(md).toContain('improved 3.0');
    expect(md).toContain(POSITION_CHANGE_NOTE);
    expect(md).toContain('## Top queries by area');
    expect(md).toContain('optician birmingham');
    expect(md).toContain('## Location pages');
    expect(md).toContain('### Near me');
    expect(md).toContain('20 impressions');
    expect(md).toContain('### Zero impressions');
  });
});
