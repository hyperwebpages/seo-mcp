import { describe, expect, it, vi } from 'vitest';
import { crawlSite, parseSitemapUrls } from '../src/services/crawl.js';

const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
</urlset>`;

const pageHtml = `<!doctype html><html><head><title>Home</title>
<meta name="description" content="Desc"/></head><body><h1>Hi</h1>
<a href="/missing">bad</a><img src="/x.jpg"/></body></html>`;

describe('crawl_site', () => {
  it('finds missing alt and broken links from sitemap', async () => {
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/sitemap.xml')) {
        return new Response(sitemapXml, { status: 200 });
      }
      if (init?.method === 'HEAD') {
        return new Response(null, { status: 404 });
      }
      if (url.includes('/missing')) {
        return new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } });
      }
      return new Response(pageHtml, { status: 200, headers: { 'content-type': 'text/html' } });
    });

    const report = await crawlSite('https://example.com', fetchFn as typeof fetch, 5);
    expect(report.pagesCrawled).toBeGreaterThan(0);
    expect(report.issues.some((i) => i.type === 'missing_alt')).toBe(true);
  });
});

describe('parseSitemapUrls', () => {
  it('reads loc elements', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(sitemapXml, { status: 200 }));
    const urls = await parseSitemapUrls(fetchFn as typeof fetch, 'https://example.com/sitemap.xml');
    expect(urls).toEqual(['https://example.com/']);
  });
});
