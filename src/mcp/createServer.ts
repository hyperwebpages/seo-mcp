import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod';
import { mergeSiteIntoConfig, type AppConfig } from '../config.js';
import { getSite, listSitesForMcp } from '../sites.js';
import type { GoogleClients } from '../services/googleAuth.js';
import {
  gscComparePeriods,
  gscInspectUrl,
  gscPagePerformance,
  gscPropertyTotals,
  gscTopQueries,
} from '../services/gsc.js';
import { gscLocalVisibility } from '../services/gscLocalVisibility.js';
import { ga4Conversions, ga4LandingPages } from '../services/ga4.js';
import { runPageSpeed } from '../services/pagespeed.js';
import { crawlSite } from '../services/crawl.js';
import { find404s } from '../services/find404s.js';
import { generateSeoReport } from '../services/report.js';
import { bingBacklinksStub, gbpPerformanceStub } from '../services/phase2.js';
import { find404sInputSchema, gscLocalVisibilityInputSchema, withSiteParam } from './toolSchemas.js';

export type ServerDeps = {
  cfg: AppConfig;
  getClients: () => GoogleClients;
  fetchFn?: typeof fetch;
};

function jsonResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

function ga4NotConfiguredResult(siteId: string) {
  return jsonResult({
    ok: false,
    error: 'GA4 not configured for this site',
    site: siteId,
    message:
      'No GA4 property id is set for this site. Add the site GA4 property id to the server environment (see README), then grant the service account Viewer access on that GA4 property.',
  });
}

function ga4QueryFailedResult(siteId: string, error: unknown) {
  return jsonResult({
    ok: false,
    status: 'error',
    site: siteId,
    message:
      'Could not read GA4 for this site. If the property is new or the site is not sending hits yet, expect empty data rather than a hard failure once the tag is live.',
    detail: error instanceof Error ? error.message : String(error),
  });
}

export function createMcpServer(deps: ServerDeps): McpServer {
  const { cfg, getClients } = deps;
  const registry = cfg.siteRegistry;
  const server = new McpServer({
    name: 'seo-mcp',
    version: cfg.appVersion,
  });

  server.registerTool(
    'list_sites',
    {
      description:
        'List configured client sites and which integrations (GSC, GA4, local visibility) are available for each. Includes the Google service account email to add in Search Console / GA4.',
      inputSchema: {},
    },
    async () => jsonResult(listSitesForMcp(registry, cfg.serviceAccountClientEmail)),
  );

  server.registerTool(
    'gsc_top_queries',
    {
      description: 'Google Search Console top queries with clicks, impressions, CTR, and position.',
      inputSchema: withSiteParam(registry, {
        days: z.number().int().min(1).max(90).default(28),
        limit: z.number().int().min(1).max(500).default(25),
      }),
    },
    async ({ site: siteId, days, limit }) => {
      const merged = mergeSiteIntoConfig(cfg, siteId);
      const data = await gscTopQueries(getClients(), merged.gscSiteUrl!, days, limit);
      return jsonResult(data);
    },
  );

  server.registerTool(
    'gsc_page_performance',
    {
      description: 'Google Search Console page performance metrics.',
      inputSchema: withSiteParam(registry, {
        days: z.number().int().min(1).max(90).default(28),
        limit: z.number().int().min(1).max(500).default(25),
      }),
    },
    async ({ site: siteId, days, limit }) => {
      const merged = mergeSiteIntoConfig(cfg, siteId);
      const data = await gscPagePerformance(getClients(), merged.gscSiteUrl!, days, limit);
      return jsonResult(data);
    },
  );

  server.registerTool(
    'gsc_compare_periods',
    {
      description: 'Compare GSC query performance vs the previous period (movers up/down).',
      inputSchema: withSiteParam(registry, {
        days: z.number().int().min(1).max(90).default(28),
        minImpressions: z.number().int().min(0).max(1000).default(10),
      }),
    },
    async ({ site: siteId, days, minImpressions }) => {
      const merged = mergeSiteIntoConfig(cfg, siteId);
      const data = await gscComparePeriods(getClients(), merged.gscSiteUrl!, days, minImpressions);
      return jsonResult(data);
    },
  );

  server.registerTool(
    'gsc_local_visibility',
    {
      description:
        'GSC performance by area/region (GB only): summary, top queries, /locations/* pages, and capped flags. Optional inputs: locations, minImpressions (default 5), flagLimit (default 15, max 200).',
      inputSchema: withSiteParam(registry, gscLocalVisibilityInputSchema),
    },
    async ({ site: siteId, days, locations, minImpressions, flagLimit }) => {
      const siteConfig = getSite(registry, siteId);
      const markdown = await gscLocalVisibility(getClients(), {
        days,
        locations,
        minImpressions,
        flagLimit,
        gscSiteUrl: siteConfig.gscProperty,
        siteOrigin: siteConfig.baseUrl,
        defaultTownSlugs: siteConfig.towns,
        sitemapUrl: siteConfig.sitemapUrl,
        fetchFn: deps.fetchFn,
      });
      return {
        content: [{ type: 'text' as const, text: markdown }],
      };
    },
  );

  server.registerTool(
    'gsc_inspect_url',
    {
      description: 'URL Inspection API — indexing status for a URL.',
      inputSchema: withSiteParam(registry, {
        url: z.string().url(),
      }),
    },
    async ({ site: siteId, url }) => {
      const merged = mergeSiteIntoConfig(cfg, siteId);
      const data = await gscInspectUrl(getClients(), merged.gscSiteUrl!, url);
      return jsonResult(data);
    },
  );

  server.registerTool(
    'ga4_landing_pages',
    {
      description: 'GA4 landing pages with sessions, engagement rate, and key events.',
      inputSchema: withSiteParam(registry, {
        days: z.number().int().min(1).max(90).default(28),
      }),
    },
    async ({ site: siteId, days }) => {
      const siteConfig = getSite(registry, siteId);
      if (!siteConfig.ga4PropertyId) {
        return ga4NotConfiguredResult(siteId);
      }
      const merged = mergeSiteIntoConfig(cfg, siteId);
      const clients = getClients();
      try {
        const gscTotals = await gscPropertyTotals(clients, merged.gscSiteUrl!, days);
        const data = await ga4LandingPages(clients, siteConfig.ga4PropertyId, days, {
          gscClicksSamePeriod: gscTotals.clicks,
        });
        return jsonResult(data);
      } catch (error) {
        return ga4QueryFailedResult(siteId, error);
      }
    },
  );

  server.registerTool(
    'ga4_conversions',
    {
      description: 'GA4 phone and form conversion events by landing page.',
      inputSchema: withSiteParam(registry, {
        days: z.number().int().min(1).max(90).default(28),
      }),
    },
    async ({ site: siteId, days }) => {
      const siteConfig = getSite(registry, siteId);
      if (!siteConfig.ga4PropertyId) {
        return ga4NotConfiguredResult(siteId);
      }
      const merged = mergeSiteIntoConfig(cfg, siteId);
      const clients = getClients();
      try {
        const gscTotals = await gscPropertyTotals(clients, merged.gscSiteUrl!, days);
        const data = await ga4Conversions(
          clients,
          siteConfig.ga4PropertyId,
          days,
          merged.ga4PhoneEvent,
          merged.ga4FormEvent,
          { gscClicksSamePeriod: gscTotals.clicks },
        );
        return jsonResult(data);
      } catch (error) {
        return ga4QueryFailedResult(siteId, error);
      }
    },
  );

  server.registerTool(
    'pagespeed',
    {
      description: 'PageSpeed Insights — Core Web Vitals and Lighthouse performance score.',
      inputSchema: withSiteParam(registry, {
        url: z.string().url(),
        strategy: z.enum(['mobile', 'desktop']).default('mobile'),
      }),
    },
    async ({ url, strategy }) => {
      const data = await runPageSpeed(url, strategy, cfg.pagespeedApiKey);
      return jsonResult(data);
    },
  );

  server.registerTool(
    'crawl_site',
    {
      description:
        'Crawl from sitemap.xml — broken links, title/meta issues, H1, alt text, schema, redirect chains.',
      inputSchema: withSiteParam(registry, {}),
    },
    async ({ site: siteId }) => {
      const siteConfig = getSite(registry, siteId);
      const data = await crawlSite(siteConfig.baseUrl, deps.fetchFn ?? fetch, {
        sitemapUrl: siteConfig.sitemapUrl,
      });
      return jsonResult(data);
    },
  );

  server.registerTool(
    'find_404s',
    {
      description:
        'Rebuild candidate URLs from GSC page analytics + sitemap (GSC does not expose the Page indexing 404 report list), live-check them, optionally inspect 404s in Search Console, and suggest Next.js redirects.',
      inputSchema: withSiteParam(registry, find404sInputSchema),
    },
    async ({ site: siteId, days, inspect, maxUrls, extraUrls }) => {
      const siteConfig = getSite(registry, siteId);
      const data = await find404s(getClients(), siteConfig, {
        days,
        inspect,
        maxUrls,
        extraUrls,
        fetchFn: deps.fetchFn,
      });
      return jsonResult(data);
    },
  );

  server.registerTool(
    'generate_seo_report',
    {
      description: 'Run SEO data collection and return a markdown report with prioritized tasks.',
      inputSchema: withSiteParam(registry, {
        days: z.number().int().min(1).max(90).default(28),
        commitToGithub: z.boolean().optional(),
      }),
    },
    async ({ site: siteId, days, commitToGithub }) => {
      const merged = mergeSiteIntoConfig(cfg, siteId);
      const reportCfg = {
        ...merged,
        commitReportToGithub: commitToGithub ?? cfg.commitReportToGithub,
      };
      const markdown = await generateSeoReport(
        { clients: getClients(), cfg: reportCfg, fetchFn: deps.fetchFn, siteId },
        { days },
      );
      return {
        content: [{ type: 'text' as const, text: markdown }],
      };
    },
  );

  if (cfg.enableGbpPerformance) {
    server.registerTool(
      'gbp_performance',
      {
        description: 'Google Business Profile performance (Phase 2 stub).',
        inputSchema: withSiteParam(registry, {}),
      },
      async () => jsonResult(await gbpPerformanceStub()),
    );
  }

  if (cfg.enableBingBacklinks) {
    server.registerTool(
      'bing_backlinks',
      {
        description: 'Bing Webmaster Tools backlinks (Phase 2 stub).',
        inputSchema: withSiteParam(registry, {}),
      },
      async () => jsonResult(await bingBacklinksStub()),
    );
  }

  return server;
}
