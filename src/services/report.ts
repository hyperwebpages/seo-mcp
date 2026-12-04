import type { AppConfig } from '../config.js';
import { getSite } from '../sites.js';
import { urlToLikelyRepoPath } from '../lib/repoPath.js';
import type { GoogleClients } from './googleAuth.js';
import { reportClickLosers, reportClickWinners } from '../lib/gscCompare.js';
import { resolveHomepageInspectUrl } from '../lib/homepageUrl.js';
import {
  gscComparePeriods,
  gscInspectUrl,
  gscPagePerformance,
  gscPropertyTotals,
  gscTopQueries,
  type GscMover,
} from './gsc.js';
import { ga4Conversions, ga4LandingPages } from './ga4.js';
import { runPageSpeed } from './pagespeed.js';
import { crawlSite, type CrawlIssue } from './crawl.js';
import { commitReportToGithub } from './github.js';

export type SeoTask = {
  priority: 'high' | 'medium' | 'low';
  pageUrl: string;
  repoPath: string;
  issue: string;
  suggestedChange: string;
  supportingData: string;
};

export type ReportInputs = {
  days?: number;
  inspectHome?: boolean;
};

export type SeoServices = {
  clients: GoogleClients;
  cfg: AppConfig;
  fetchFn?: typeof fetch;
  siteId?: string;
};

function formatPositionMover(m: GscMover): string {
  if (m.positionChange === 'new' || m.positionChange === 'lost') {
    return m.positionChange;
  }
  if (m.positionsGained === null || m.positionDelta === null) {
    return m.positionChange;
  }
  return `${m.positionChange} (${m.positionsGained >= 0 ? '+' : ''}${m.positionsGained.toFixed(1)} positions)`;
}

function moversToMarkdown(title: string, movers: GscMover[]): string {
  if (movers.length === 0) return `### ${title}\n\n_No data._\n`;
  const lines = movers.slice(0, 10).map((m) => {
    return `- **${m.query}** — clicks Δ ${m.clicksDelta}, impressions Δ ${m.impressionsDelta}, position: ${formatPositionMover(m)}`;
  });
  return `### ${title}\n\n${lines.join('\n')}\n`;
}

function crawlIssueToTask(issue: CrawlIssue, siteOrigin: string): SeoTask {
  const pageUrl = issue.pageUrl;
  const repoPath = urlToLikelyRepoPath(pageUrl, siteOrigin);
  switch (issue.type) {
    case 'missing_title':
      return {
        priority: 'high',
        pageUrl,
        repoPath,
        issue: 'Missing page title',
        suggestedChange: 'Add a unique, descriptive `<title>` in the page metadata or layout.',
        supportingData: issue.detail,
      };
    case 'missing_meta_description':
      return {
        priority: 'medium',
        pageUrl,
        repoPath,
        issue: 'Missing meta description',
        suggestedChange: 'Add `metadata.description` (App Router) or `<meta name="description">`.',
        supportingData: issue.detail,
      };
    case 'missing_h1':
      return {
        priority: 'medium',
        pageUrl,
        repoPath,
        issue: 'Missing H1',
        suggestedChange: 'Add a single visible H1 that matches the primary search intent for the page.',
        supportingData: issue.detail,
      };
    case 'missing_alt':
      return {
        priority: 'low',
        pageUrl,
        repoPath,
        issue: 'Image missing alt text',
        suggestedChange: 'Add descriptive `alt` attributes for accessibility and image search.',
        supportingData: issue.detail,
      };
    case 'broken_link':
      return {
        priority: 'high',
        pageUrl,
        repoPath,
        issue: 'Broken link',
        suggestedChange: 'Fix or remove the broken href; add a redirect if the target moved.',
        supportingData: issue.detail,
      };
    case 'duplicate_title':
      return {
        priority: 'high',
        pageUrl,
        repoPath,
        issue: 'Duplicate title tag',
        suggestedChange: 'Give each URL a unique title; differentiate brand vs service pages.',
        supportingData: issue.detail,
      };
    case 'duplicate_meta_description':
      return {
        priority: 'medium',
        pageUrl,
        repoPath,
        issue: 'Duplicate meta description',
        suggestedChange: 'Write unique descriptions per page with clear calls to action.',
        supportingData: issue.detail,
      };
    case 'schema_error':
      return {
        priority: 'medium',
        pageUrl,
        repoPath,
        issue: 'Structured data error',
        suggestedChange: 'Fix JSON-LD syntax and validate in Google Rich Results Test.',
        supportingData: issue.detail,
      };
    case 'redirect_chain':
      return {
        priority: 'medium',
        pageUrl,
        repoPath,
        issue: 'Redirect chain',
        suggestedChange: 'Point links and redirects directly to the final URL (single hop).',
        supportingData: issue.detail,
      };
    default:
      return {
        priority: 'low',
        pageUrl,
        repoPath,
        issue: issue.type,
        suggestedChange: 'Review and fix.',
        supportingData: issue.detail,
      };
  }
}

function tasksToMarkdown(tasks: SeoTask[]): string {
  if (tasks.length === 0) return '_No automated tasks generated._\n';
  return tasks
    .map(
      (t, i) => `#### Task ${i + 1} (${t.priority})

- **Page:** ${t.pageUrl}
- **Likely repo file:** \`${t.repoPath}\`
- **Issue:** ${t.issue}
- **Suggested change:** ${t.suggestedChange}
- **Supporting data:** ${t.supportingData}
`,
    )
    .join('\n');
}

export async function generateSeoReport(services: SeoServices, inputs: ReportInputs = {}): Promise<string> {
  const days = inputs.days ?? 28;
  const { clients, cfg } = services;
  const siteId = services.siteId ?? cfg.siteRegistry.defaultSiteId;
  const site = getSite(cfg.siteRegistry, siteId);
  const siteOrigin = cfg.siteOrigin ?? site.baseUrl;
  const gscProperty = cfg.gscSiteUrl ?? site.gscProperty;

  const fetchFn = services.fetchFn ?? fetch;

  const [topQueries, pagePerformance, compare, gscTotals, crawl] = await Promise.all([
    gscTopQueries(clients, gscProperty, days, 25),
    gscPagePerformance(clients, gscProperty, days, 25),
    gscComparePeriods(clients, gscProperty, days),
    gscPropertyTotals(clients, gscProperty, days),
    crawlSite(siteOrigin, fetchFn, { sitemapUrl: site.sitemapUrl }),
  ]);

  let landingPagesResult: Awaited<ReturnType<typeof ga4LandingPages>> | null = null;
  if (cfg.ga4PropertyId) {
    landingPagesResult = await ga4LandingPages(clients, cfg.ga4PropertyId, days, {
      gscClicksSamePeriod: gscTotals.clicks,
    });
  }

  let conversionsResult: Awaited<ReturnType<typeof ga4Conversions>> | null = null;
  let conversionsNote = '';
  if (cfg.ga4PropertyId) {
    try {
      conversionsResult = await ga4Conversions(
        clients,
        cfg.ga4PropertyId,
        days,
        cfg.ga4PhoneEvent,
        cfg.ga4FormEvent,
        { gscClicksSamePeriod: gscTotals.clicks },
      );
      if (conversionsResult.rows.length === 0) {
        const sample =
          conversionsResult.meta.sampleEventNames.length > 0
            ? ` Top events in property: ${conversionsResult.meta.sampleEventNames
                .slice(0, 8)
                .map((e) => `\`${e.eventName}\` (${e.eventCount})`)
                .join(', ')}.`
            : '';
        conversionsNote =
          `_No events for \`${cfg.ga4PhoneEvent}\` / \`${cfg.ga4FormEvent}\` in this period (totals ${conversionsResult.meta.phoneEventTotal} / ${conversionsResult.meta.formEventTotal}).` +
          ` Check GA4 event names and tagging.${sample}_`;
      }
    } catch (error) {
      conversionsNote = `_Conversion metrics unavailable: ${error instanceof Error ? error.message : String(error)}_`;
    }
  } else {
    conversionsNote = '_GA4 not configured for this site._';
  }

  const homeUrl = await resolveHomepageInspectUrl(siteOrigin, fetchFn);
  const pageSpeed = await runPageSpeed(homeUrl, 'mobile', cfg.pagespeedApiKey);

  let inspectionSummary = '';
  if (inputs.inspectHome !== false) {
    const inspection = await gscInspectUrl(clients, gscProperty, homeUrl);
    inspectionSummary = `- Homepage indexing verdict: **${inspection.verdict ?? 'unknown'}** (${inspection.coverageState ?? 'n/a'})`;
  }

  const tasks: SeoTask[] = crawl.issues.map((i) => crawlIssueToTask(i, siteOrigin));

  for (const mover of compare.positionLosers.filter((m) => m.previous.impressions >= 20).slice(0, 3)) {
    tasks.push({
      priority: 'high',
      pageUrl: homeUrl,
      repoPath: urlToLikelyRepoPath(homeUrl, siteOrigin),
      issue: `Search visibility declined for query “${mover.query}”`,
      suggestedChange:
        'Review the best-ranking URL for this query; refresh title, H1, and content to match intent; check internal links.',
      supportingData: `Clicks Δ ${mover.clicksDelta}, impressions Δ ${mover.impressionsDelta}, position ${formatPositionMover(mover)}`,
    });
  }

  for (const page of pagePerformance.filter((p) => p.impressions > 100 && p.ctr < 0.02).slice(0, 5)) {
    tasks.push({
      priority: 'medium',
      pageUrl: page.page,
      repoPath: urlToLikelyRepoPath(page.page, siteOrigin),
      issue: 'Low CTR for high-impression page',
      suggestedChange: 'Improve title and meta description; align H1 with top queries for this URL.',
      supportingData: `Impressions ${page.impressions}, CTR ${(page.ctr * 100).toFixed(2)}%, avg position ${page.position.toFixed(1)}`,
    });
  }

  if (pageSpeed.performanceScore !== null && pageSpeed.performanceScore < 80) {
    tasks.push({
      priority: 'high',
      pageUrl: homeUrl,
      repoPath: urlToLikelyRepoPath(homeUrl, siteOrigin),
      issue: 'Homepage performance score below target',
      suggestedChange: 'Address Lighthouse opportunities (images, render-blocking JS, LCP element).',
      supportingData: `Mobile performance ${pageSpeed.performanceScore}; LCP ${pageSpeed.lcpMs}ms, CLS ${pageSpeed.cls}`,
    });
  }

  const winMovers = reportClickWinners(compare);
  const lossMovers = reportClickLosers(compare);

  const report = `# SEO report — ${site.displayName} (${gscProperty})

_Generated: ${new Date().toISOString()}_  
_Period: last ${days} days_

## Summary

- **GSC clicks (property total):** ${gscTotals.clicks}
- **GSC impressions (property total):** ${gscTotals.impressions}
- **Pages crawled:** ${crawl.pagesCrawled}
- **Issues found on-site:** ${crawl.issues.length}
- **Mobile performance (homepage):** ${pageSpeed.performanceScore ?? 'n/a'}
${inspectionSummary ? `- ${inspectionSummary.replace(/^- /, '')}` : ''}

## Wins

${moversToMarkdown('Queries gaining clicks', winMovers)}

## Losses

${moversToMarkdown('Queries losing clicks', lossMovers)}

## Search Console — top queries

| Query | Clicks | Impressions | CTR | Position |
| --- | ---: | ---: | ---: | ---: |
${topQueries
  .slice(0, 15)
  .map(
    (q) =>
      `| ${q.query.replace(/\|/g, '\\|')} | ${q.clicks} | ${q.impressions} | ${(q.ctr * 100).toFixed(2)}% | ${q.position.toFixed(1)} |`,
  )
  .join('\n')}

## GA4 — landing pages (top)

${
  landingPagesResult
    ? [
        `_GA4 property \`${landingPagesResult.meta.propertyId}\`, ${landingPagesResult.meta.startDate}–${landingPagesResult.meta.endDate}, ${landingPagesResult.meta.totalSessions} total sessions._`,
        landingPagesResult.meta.keyEventsByEventName.length
          ? `_Key events credited in GA4 admin this period: ${landingPagesResult.meta.keyEventsByEventName
              .map((e) => `\`${e.eventName}\` (${e.keyEvents})`)
              .join(', ')}._`
          : '_No keyEvents metric on any event — check GA4 Admin → Events → Mark as key event._',
        landingPagesResult.dataQuality?.note ? `_${landingPagesResult.dataQuality.note}_` : '',
        landingPagesResult.rows.length
          ? landingPagesResult.rows
              .slice(0, 10)
              .map(
                (p) =>
                  `- ${p.pagePath} — sessions ${p.sessions}, engagement ${(p.engagementRate * 100).toFixed(1)}%, key events ${p.keyEvents}`,
              )
          : '_No landing-page rows returned (property may have very low traffic or no landingPage data in range)._',
      ]
        .flat()
        .filter(Boolean)
        .join('\n')
    : '_No landing page data in this period (or GA4 not configured)._'
}

## GA4 — conversions by page

${
  conversionsResult?.rows.length
    ? conversionsResult.rows
        .slice(0, 10)
        .map((c) => `- ${c.pagePath} — phone ${c.phoneEvents}, forms ${c.formEvents}`)
        .join('\n')
    : conversionsNote
}

## Tasks

${tasksToMarkdown(tasks.slice(0, 40))}
`;

  if (cfg.commitReportToGithub && cfg.githubToken && cfg.websiteRepo?.includes('/')) {
    await commitReportToGithub(cfg.githubToken, cfg.websiteRepo, report, {
      branch: cfg.websiteReportBranch,
    });
  }

  return report;
}
