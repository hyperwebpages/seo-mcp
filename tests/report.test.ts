import { describe, expect, it, vi } from 'vitest';
import { generateSeoReport } from '../src/services/report.js';
import type { AppConfig } from '../src/config.js';
import type { GoogleClients } from '../src/services/googleAuth.js';
import { loadSiteRegistry } from '../src/sites.js';

describe('generate_seo_report', () => {
  it('uses property-level GSC totals and traffic-sorted queries in markdown', async () => {
    const query = vi.fn().mockImplementation((req: { requestBody?: { dimensions?: string[] } }) => {
      const dims = req.requestBody?.dimensions ?? [];
      if (dims.length === 0) {
        return Promise.resolve({
          data: { rows: [{ clicks: 31, impressions: 500, ctr: 0.06, position: 8 }] },
        });
      }
      if (dims[0] === 'query') {
        return Promise.resolve({
          data: {
            rows: [
              { keys: ['zzz'], clicks: 1, impressions: 10, ctr: 0.1, position: 4 },
              { keys: ['alpha winner'], clicks: 10, impressions: 50, ctr: 0.2, position: 3 },
            ],
          },
        });
      }
      if (dims[0] === 'page') {
        return Promise.resolve({ data: { rows: [] } });
      }
      return Promise.resolve({ data: { rows: [] } });
    });

    const clients = {
      searchconsole: {
        searchanalytics: { query },
        urlInspection: {
          index: {
            inspect: vi.fn().mockResolvedValue({
              data: { inspectionResult: { indexStatusResult: { verdict: 'PASS' } } },
            }),
          },
        },
      },
      analyticsdata: {
        properties: {
          runReport: vi.fn().mockResolvedValue({ data: { rows: [] } }),
        },
      },
    } as unknown as GoogleClients;

    const inspect = vi.mocked(clients.searchconsole.urlInspection.index.inspect);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('pagespeedonline')) {
          return {
            ok: true,
            json: async () => ({
              lighthouseResult: {
                categories: { performance: { score: 0.9 } },
                audits: {},
              },
            }),
          } as Response;
        }
        if (String(url).includes('sitemap.xml')) {
          return new Response(
            `<urlset><url><loc>https://www.example.com/</loc></url></urlset>`,
            { status: 200 },
          );
        }
        return new Response(
          '<html><head><title>T</title><meta name="description" content="D"/></head><body><h1>x</h1></body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }),
    );

    const cfg: AppConfig = {
      port: 3100,
      host: '0.0.0.0',
      mcpSecret: 'x'.repeat(20),
      gscSiteUrl: 'https://example.com/',
      siteOrigin: 'https://example.com',
      commitReportToGithub: false,
      enableGbpPerformance: false,
      enableBingBacklinks: false,
      commitSha: 'test',
      appVersion: '1.0.0',
      ga4PhoneEvent: 'phone_click',
      ga4FormEvent: 'form_submit',
      websiteRepo: 'my-org/my-website',
      websiteReportBranch: 'seo-reports',
      siteRegistry: loadSiteRegistry({
        MCP_SECRET: 'x'.repeat(20),
        GSC_SITE_URL: 'https://example.com/',
        SITE_ORIGIN: 'https://example.com',
      }),
      serviceAccountClientEmail: null,
      trustProxy: true,
    };

    const md = await generateSeoReport({ clients, cfg }, { days: 7 });
    expect(md).toContain('# SEO report');
    expect(md).toContain('**GSC clicks (property total):** 31');
    expect(md).toContain('alpha winner');
    const querySection = md.split('## Search Console — top queries')[1]?.split('##')[0] ?? '';
    expect(querySection.indexOf('alpha winner')).toBeLessThan(querySection.indexOf('zzz'));
    expect(inspect.mock.calls[0][0].requestBody.inspectionUrl).toBe('https://www.example.com/');
  });
});
