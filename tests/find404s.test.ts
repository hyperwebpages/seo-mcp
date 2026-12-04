import { describe, expect, it, vi } from 'vitest';
import {
  find404s,
  followRedirectChain,
  suggestTargetFromSitemap,
} from '../src/services/find404s.js';
import type { GoogleClients } from '../src/services/googleAuth.js';

const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/blog/tags/home-eye-test/</loc></url>
  <url><loc>https://example.com/care-homes/west-midlands</loc></url>
</urlset>`;

function mockClients(gscPages: { page: string; impressions?: number }[]): GoogleClients {
  const query = vi.fn().mockResolvedValue({
    data: {
      rows: gscPages.map((p) => ({
        keys: [p.page],
        clicks: 1,
        impressions: p.impressions ?? 10,
        ctr: 0.1,
        position: 5,
      })),
    },
  });
  const inspect = vi.fn().mockImplementation(async ({ requestBody }: { requestBody: { inspectionUrl: string } }) => ({
    data: {
      inspectionResult: {
        indexStatusResult: {
          verdict: 'FAIL',
          coverageState: 'Not found (404)',
          pageFetchState: 'NOT_FOUND',
          lastCrawlTime: '2026-01-01T00:00:00Z',
          referringUrls: requestBody.inspectionUrl.includes('Home+Eye+Test')
            ? ['https://cdn.squarespace.com/old', 'https://example.com/live-page']
            : [],
        },
      },
    },
  }));
  return {
    searchconsole: {
      searchanalytics: { query },
      urlInspection: { index: { inspect } },
    },
  } as unknown as GoogleClients;
}

describe('suggestTargetFromSitemap', () => {
  it('maps old blog tag paths to new tag slugs', () => {
    const sitemap = [
      'https://example.com/blog/tags/home-eye-test/',
      'https://example.com/about',
    ];
    const suggestion = suggestTargetFromSitemap(
      'https://example.com/blog/tag/Home+Eye+Test',
      sitemap,
      'https://example.com',
    );
    expect(suggestion).not.toBeNull();
    expect(suggestion!.url).toContain('home-eye-test');
    expect(['high', 'medium', 'low']).toContain(suggestion!.confidence);
  });
});

describe('followRedirectChain', () => {
  it('follows manual redirects up to the hop limit', async () => {
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.redirect !== 'manual') throw new Error('expected manual redirect');
      if (url === 'https://example.com/a') {
        return new Response('', { status: 301, headers: { Location: '/b' } });
      }
      if (url === 'https://example.com/b') {
        return new Response('ok', { status: 200 });
      }
      return new Response('nope', { status: 404 });
    });
    const result = await followRedirectChain(fetchFn as typeof fetch, 'https://example.com/a');
    expect(result.finalStatus).toBe(200);
    expect(result.chain).toHaveLength(2);
  });
});

describe('find_404s', () => {
  it('classifies GSC 404 candidates and returns export_redirects', async () => {
    const clients = mockClients([
      { page: 'https://example.com/blog/tag/Home+Eye+Test', impressions: 50 },
      { page: 'https://example.com/ok-page', impressions: 5 },
    ]);

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/sitemap.xml')) {
        return new Response(sitemapXml, { status: 200 });
      }
      if (url.includes('Home+Eye+Test') || url.includes('home-eye-test')) {
        if (init?.redirect === 'manual') {
          return new Response('missing', { status: 404 });
        }
      }
      if (url.includes('/ok-page')) {
        return new Response('fine', { status: 200 });
      }
      return new Response('nope', { status: 404 });
    });

    const result = await find404s(
      clients,
      {
        id: 'default',
        baseUrl: 'https://example.com',
        sitemapUrl: 'https://example.com/sitemap.xml',
        gscProperty: 'https://example.com/',
      },
      { days: 90, inspect: true, maxUrls: 50, fetchFn: fetchFn as typeof fetch },
    );

    expect(result.summary.candidates).toBeGreaterThanOrEqual(2);
    expect(result.notFound.length).toBeGreaterThanOrEqual(1);
    expect(result.notFound[0].gscCoverageState).toBe('Not found (404)');
    expect(result.export_redirects.length).toBeGreaterThanOrEqual(1);
    expect(result.export_redirects[0].permanent).toBe(true);
    expect(result.externalReferrers.some((e) => e.url.includes('squarespace'))).toBe(true);
  });

  it('dedupes http/www variants onto the same site domain', async () => {
    const clients = mockClients([
      { page: 'http://www.example.com/duplicate', impressions: 1 },
      { page: 'https://example.com/duplicate', impressions: 2 },
    ]);

    const emptySitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>`;

    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('/sitemap.xml')) {
        return new Response(emptySitemap, { status: 200 });
      }
      return new Response('gone', { status: 404 });
    });

    const result = await find404s(
      clients,
      {
        id: 'default',
        baseUrl: 'https://example.com',
        sitemapUrl: 'https://example.com/sitemap.xml',
        gscProperty: 'https://example.com/',
      },
      { inspect: false, maxUrls: 10, fetchFn: fetchFn as typeof fetch },
    );

    expect(result.summary.candidates).toBe(1);
  });
});
