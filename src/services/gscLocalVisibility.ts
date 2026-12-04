import { dateRangeEndingToday, previousPeriodRange } from '../lib/dates.js';
import { parseSitemapUrls, type FetchFn } from './crawl.js';
import type { GoogleClients } from './googleAuth.js';
import { gscQueryPageRowsGbr, type GscQueryPageRow } from './gscQueryPage.js';

export type TownLocation = {
  slug: string;
  name: string;
  pageUrl: string;
};

export type GscLocalVisibilityInput = {
  days: number;
  locations?: string[];
  siteOrigin: string;
  gscSiteUrl: string;
  fetchFn?: FetchFn;
  minImpressions?: number;
  flagLimit?: number;
  /** Registry town slugs when no `locations` input and sitemap has no /locations/* URLs. */
  defaultTownSlugs?: string[];
  sitemapUrl?: string;
};

const REGION_SLUGS = new Set(['midlands', 'uk-wide']);

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function slugToDisplayName(slug: string): string {
  return slug.replace(/-/g, ' ');
}

export function isRegionSlug(slug: string): boolean {
  return REGION_SLUGS.has(slug.toLowerCase());
}

export function extractTownLocationsFromUrls(urls: string[]): TownLocation[] {
  const re = /\/locations\/([^/]+)\/?$/i;
  const towns: TownLocation[] = [];
  for (const url of urls) {
    const m = url.match(re);
    if (!m) continue;
    const slug = m[1].toLowerCase();
    towns.push({
      slug,
      name: slugToDisplayName(slug),
      pageUrl: url.split('#')[0].replace(/\/$/, '') + '/',
    });
  }
  const bySlug = new Map<string, TownLocation>();
  for (const t of towns) {
    if (!bySlug.has(t.slug)) bySlug.set(t.slug, t);
  }
  return [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

export async function resolveTownLocations(
  siteOrigin: string,
  fetchFn: FetchFn,
  locations?: string[],
  options?: { defaultTownSlugs?: string[]; sitemapUrl?: string },
): Promise<TownLocation[]> {
  if (locations && locations.length > 0) {
    const origin = siteOrigin.replace(/\/$/, '');
    return locations.map((loc) => {
      const slug = loc.toLowerCase().trim().replace(/\s+/g, '-');
      return {
        slug,
        name: slugToDisplayName(slug),
        pageUrl: `${origin}/locations/${slug}/`,
      };
    });
  }
  const origin = siteOrigin.replace(/\/$/, '');
  const sitemapUrl = options?.sitemapUrl ?? `${origin}/sitemap.xml`;
  const urls = await parseSitemapUrls(fetchFn, sitemapUrl);
  const fromSitemap = extractTownLocationsFromUrls(urls);
  if (fromSitemap.length > 0) return fromSitemap;
  if (options?.defaultTownSlugs && options.defaultTownSlugs.length > 0) {
    return options.defaultTownSlugs.map((loc) => {
      const slug = loc.toLowerCase().trim().replace(/\s+/g, '-');
      return {
        slug,
        name: slugToDisplayName(slug),
        pageUrl: `${origin}/locations/${slug}/`,
      };
    });
  }
  return [];
}

export function queryMatchesTown(query: string, town: TownLocation): boolean {
  if (town.slug === 'uk-wide') return false;
  if (town.slug === 'midlands') {
    return /\b(west\s+midlands|midlands)\b/i.test(query);
  }
  const re = new RegExp(`\\b${escapeRegex(town.slug.replace(/-/g, '[\\s-]'))}\\b`, 'i');
  if (re.test(query)) return true;
  const nameRe = new RegExp(`\\b${escapeRegex(town.name)}\\b`, 'i');
  return nameRe.test(query);
}

export function isNearMeQuery(query: string): boolean {
  return /\bnear me\b/i.test(query);
}

export function normalizeForCompare(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = u.pathname.replace(/\/$/, '') || '/';
    return `https://${host}${path}`.toLowerCase();
  } catch {
    return url.toLowerCase().replace(/\/$/, '');
  }
}

/** Accepted location landing page for a town (canonical /locations/ slug or path contains slug). */
export function isAcceptedPageForTown(pageUrl: string, town: TownLocation): boolean {
  const normalized = normalizeForCompare(pageUrl);
  const expected = normalizeForCompare(town.pageUrl);
  if (normalized === expected) return true;
  try {
    const path = new URL(pageUrl).pathname.toLowerCase();
    const slug = town.slug.toLowerCase();
    if (path.includes(`/locations/${slug}`)) return true;
    return (
      path.includes(`/${slug}-`) ||
      path.includes(`-${slug}-`) ||
      path.includes(`-${slug}/`) ||
      path.endsWith(`-${slug}`) ||
      path.includes(`/${slug}`)
    );
  } catch {
    return false;
  }
}

export function formatPositionChange(
  currentAvg: number | null,
  previousAvg: number | null,
): string {
  if (currentAvg === null) return '—';
  if (previousAvg === null) return 'new';
  const delta = previousAvg - currentAvg;
  if (Math.abs(delta) < 0.5) return 'unchanged';
  if (delta > 0) return `improved ${delta.toFixed(1)}`;
  return `declined ${Math.abs(delta).toFixed(1)}`;
}

export const POSITION_CHANGE_NOTE =
  'Lower position number is better. Improved means the average position moved closer to 1.';

type TownAgg = {
  clicks: number;
  impressions: number;
  weightedPosition: number;
};

function aggregateTown(rows: GscQueryPageRow[], towns: TownLocation[]): Map<string, TownAgg> {
  const map = new Map<string, TownAgg>();
  for (const town of towns) {
    map.set(town.slug, { clicks: 0, impressions: 0, weightedPosition: 0 });
  }
  for (const row of rows) {
    if (isNearMeQuery(row.query)) continue;
    for (const town of towns) {
      if (!queryMatchesTown(row.query, town)) continue;
      const agg = map.get(town.slug)!;
      agg.clicks += row.clicks;
      agg.impressions += row.impressions;
      agg.weightedPosition += row.position * row.impressions;
      break;
    }
  }
  return map;
}

function weightedAvg(agg: TownAgg): number | null {
  if (agg.impressions === 0) return null;
  return agg.weightedPosition / agg.impressions;
}

type QueryPageBest = { query: string; page: string; impressions: number; position: number };

export function pickBestRankingRow(rows: GscQueryPageRow[]): GscQueryPageRow | null {
  if (rows.length === 0) return null;
  return [...rows].sort((a, b) => {
    if (a.position !== b.position) return a.position - b.position;
    return b.impressions - a.impressions;
  })[0];
}

export function groupRowsByQuery(rows: GscQueryPageRow[]): Map<string, GscQueryPageRow[]> {
  const map = new Map<string, GscQueryPageRow[]>();
  for (const row of rows) {
    const list = map.get(row.query) ?? [];
    list.push(row);
    map.set(row.query, list);
  }
  return map;
}

export function queryTotalImpressions(qRows: GscQueryPageRow[]): number {
  return qRows.reduce((s, r) => s + r.impressions, 0);
}

/** Minimum total query impressions to surface competing accepted pages (overlap matters at low volume). */
export const COMPETING_PAGES_MIN_QUERY_IMPRESSIONS = 2;

export function acceptedUrlsForQuery(
  qRows: GscQueryPageRow[],
  town: TownLocation,
): Map<string, GscQueryPageRow> {
  const acceptedUrls = new Map<string, GscQueryPageRow>();
  for (const r of qRows) {
    if (r.impressions <= 0 || !isAcceptedPageForTown(r.page, town)) continue;
    const key = normalizeForCompare(r.page);
    const existing = acceptedUrls.get(key);
    if (
      !existing ||
      r.position < existing.position ||
      (r.position === existing.position && r.impressions > existing.impressions)
    ) {
      acceptedUrls.set(key, r);
    }
  }
  return acceptedUrls;
}

function formatCompetingUrlEntry(r: GscQueryPageRow): string {
  return `\`${r.page}\` (${r.position.toFixed(1)}, ${r.impressions} impr.)`;
}

function topQueriesForTown(rows: GscQueryPageRow[], town: TownLocation, limit: number): QueryPageBest[] {
  const byQuery = groupRowsByQuery(rows.filter((r) => queryMatchesTown(r.query, town)));
  const bests: QueryPageBest[] = [];
  for (const [query, qRows] of byQuery) {
    const best = pickBestRankingRow(qRows);
    if (!best) continue;
    bests.push({
      query,
      page: best.page,
      impressions: best.impressions,
      position: best.position,
    });
  }
  return bests.sort((a, b) => b.impressions - a.impressions).slice(0, limit);
}

function aggregateByPage(rows: GscQueryPageRow[]): Map<string, TownAgg> {
  const map = new Map<string, TownAgg>();
  for (const row of rows) {
    const key = normalizeForCompare(row.page);
    const agg = map.get(key) ?? { clicks: 0, impressions: 0, weightedPosition: 0 };
    agg.clicks += row.clicks;
    agg.impressions += row.impressions;
    agg.weightedPosition += row.position * row.impressions;
    map.set(key, agg);
  }
  return map;
}

type FlagItem = { type: string; impressions: number; line: string };

function capFlagSection(items: FlagItem[], flagLimit: number): string[] {
  const sorted = [...items].sort((a, b) => b.impressions - a.impressions);
  const shown = sorted.slice(0, flagLimit);
  const lines = shown.map((i) => i.line);
  const hidden = sorted.length - shown.length;
  if (hidden > 0) {
    lines.push(`+ ${hidden} more (raise the limit to see all)`);
  }
  return lines;
}

export type LocalVisibilityFlags = {
  wrongUrl: FlagItem[];
  strikingDistance: FlagItem[];
  competingPages: FlagItem[];
  nearMe: FlagItem[];
  zeroImpressions: FlagItem[];
  competingSummaryByTown: Map<string, { urls: Set<string>; queryCount: number }>;
};

export function buildLocalVisibilityFlags(
  currentRows: GscQueryPageRow[],
  towns: TownLocation[],
  minImpressions: number,
): LocalVisibilityFlags {
  const byQuery = groupRowsByQuery(currentRows);
  const wrongUrl: FlagItem[] = [];
  const strikingDistance: FlagItem[] = [];
  const competingPages: FlagItem[] = [];
  const nearMe: FlagItem[] = [];
  const zeroImpressions: FlagItem[] = [];
  const competingSummaryByTown = new Map<string, { urls: Set<string>; queryCount: number }>();

  for (const town of towns) {
    if (town.slug === 'uk-wide') continue;
    const townRows = currentRows.filter((r) => queryMatchesTown(r.query, town));
    const totalImpressions = townRows.reduce((s, r) => s + r.impressions, 0);
    if (totalImpressions === 0) {
      zeroImpressions.push({
        type: 'zeroImpressions',
        impressions: 0,
        line: `- **${town.name}**: location page exists but **zero impressions** in GSC (${town.pageUrl})`,
      });
    }
  }

  for (const town of towns) {
    if (town.slug === 'uk-wide') continue;

    for (const [query, qRows] of byQuery) {
      if (isNearMeQuery(query)) continue;
      if (!queryMatchesTown(query, town)) continue;

      const best = pickBestRankingRow(qRows);
      if (!best) continue;

      const totalImpressions = queryTotalImpressions(qRows);
      const acceptedUrls = acceptedUrlsForQuery(qRows, town);
      const isRegion = isRegionSlug(town.slug);

      if (
        !isRegion &&
        acceptedUrls.size >= 2 &&
        totalImpressions >= COMPETING_PAGES_MIN_QUERY_IMPRESSIONS
      ) {
        const parts = [...acceptedUrls.values()]
          .sort((a, b) => a.position - b.position)
          .map(formatCompetingUrlEntry);
        competingPages.push({
          type: 'competingPages',
          impressions: totalImpressions,
          line: `- **Competing pages** (${town.name}): "${query}" — ${parts.join(', ')}`,
        });
        const summary = competingSummaryByTown.get(town.slug) ?? {
          urls: new Set<string>(),
          queryCount: 0,
        };
        for (const r of acceptedUrls.values()) summary.urls.add(normalizeForCompare(r.page));
        summary.queryCount += 1;
        competingSummaryByTown.set(town.slug, summary);
        continue;
      }

      if (totalImpressions < minImpressions) continue;

      if (!isRegion && !isAcceptedPageForTown(best.page, town)) {
        wrongUrl.push({
          type: 'wrongUrl',
          impressions: totalImpressions,
          line: `- **Wrong URL** (${town.name}): "${query}" best ranks \`${best.page}\` (position ${best.position.toFixed(1)}), not an accepted page for ${town.name}`,
        });
      }

      if (best.position >= 8 && best.position <= 20) {
        strikingDistance.push({
          type: 'strikingDistance',
          impressions: totalImpressions,
          line: `- **Striking distance** (${town.name}): "${query}" position **${best.position.toFixed(1)}** → \`${best.page}\``,
        });
      }
    }
  }

  const nearMeByQuery = groupRowsByQuery(currentRows.filter((r) => isNearMeQuery(r.query)));
  for (const [query, qRows] of nearMeByQuery) {
    if (queryTotalImpressions(qRows) < minImpressions) continue;
    const best = pickBestRankingRow(qRows);
    if (!best) continue;
    nearMe.push({
      type: 'nearMe',
      impressions: best.impressions,
      line: `- **Near me**: "${query}" — ${best.impressions} impressions, position **${best.position.toFixed(1)}** → \`${best.page}\``,
    });
  }

  return {
    wrongUrl,
    strikingDistance,
    competingPages,
    nearMe,
    zeroImpressions,
    competingSummaryByTown,
  };
}

function renderFlagSection(title: string, items: FlagItem[], flagLimit: number): string {
  if (items.length === 0) return '';
  const lines = capFlagSection(items, flagLimit);
  return `### ${title}\n\n${lines.join('\n')}\n\n`;
}

export async function gscLocalVisibility(
  clients: GoogleClients,
  input: GscLocalVisibilityInput,
): Promise<string> {
  const { days, gscSiteUrl, siteOrigin } = input;
  const minImpressions = input.minImpressions ?? 5;
  const flagLimit = input.flagLimit ?? 15;
  const fetchFn = input.fetchFn ?? fetch;
  const towns = await resolveTownLocations(siteOrigin, fetchFn, input.locations, {
    defaultTownSlugs: input.defaultTownSlugs,
    sitemapUrl: input.sitemapUrl,
  });

  const currentRange = dateRangeEndingToday(days);
  const previousRange = previousPeriodRange(days);

  const [currentRows, previousRows] = await Promise.all([
    gscQueryPageRowsGbr(clients, gscSiteUrl, currentRange.start, currentRange.end),
    gscQueryPageRowsGbr(clients, gscSiteUrl, previousRange.start, previousRange.end),
  ]);

  if (currentRows.length === 0 && previousRows.length === 0) {
    return `# GSC local visibility — ${gscSiteUrl}

_Period: last ${days} days (GB only)_

_No Search Console query/page data for this period._
`;
  }

  if (towns.length === 0) {
    return `# GSC local visibility — ${gscSiteUrl}

_Generated: ${new Date().toISOString()}_
_Current period: ${currentRange.start} → ${currentRange.end}_
_Country: Great Britain (gbr)_

_No location towns configured for this site and none found under \`/locations/*\` in the sitemap._

_GSC returned ${currentRows.length} query/page rows this period — use other GSC tools for property-wide metrics._
`;
  }

  const curTown = aggregateTown(currentRows, towns);
  const prevTown = aggregateTown(previousRows, towns);
  const pageAgg = aggregateByPage(currentRows);

  const areaTowns = towns.filter((t) => !isRegionSlug(t.slug));
  const regionTowns = towns.filter((t) => isRegionSlug(t.slug));

  const summaryRows = areaTowns
    .map((town) => {
      const cur = curTown.get(town.slug)!;
      const prev = prevTown.get(town.slug)!;
      const avg = weightedAvg(cur);
      const prevAvg = weightedAvg(prev);
      return {
        area: town.name,
        clicks: cur.clicks,
        impressions: cur.impressions,
        ctr: cur.impressions ? cur.clicks / cur.impressions : 0,
        avgPosition: avg,
        positionChange: formatPositionChange(avg, prevAvg),
      };
    })
    .sort((a, b) => b.impressions - a.impressions);

  const regionRows = regionTowns
    .map((town) => {
      const cur = curTown.get(town.slug)!;
      const prev = prevTown.get(town.slug)!;
      const avg = weightedAvg(cur);
      const prevAvg = weightedAvg(prev);
      return {
        region: town.name,
        clicks: cur.clicks,
        impressions: cur.impressions,
        ctr: cur.impressions ? cur.clicks / cur.impressions : 0,
        avgPosition: avg,
        positionChange: formatPositionChange(avg, prevAvg),
      };
    })
    .sort((a, b) => b.impressions - a.impressions);

  const flags = buildLocalVisibilityFlags(currentRows, towns, minImpressions);

  let md = `# GSC local visibility — ${gscSiteUrl}

_Generated: ${new Date().toISOString()}_
_Current period: ${currentRange.start} → ${currentRange.end}_
_Previous period: ${previousRange.start} → ${previousRange.end}_
_Country: Great Britain (gbr)_
_Locations tracked: ${towns.length} · min impressions for flags: ${minImpressions} · flag limit: ${flagLimit}_

## Summary by area

| Area | Clicks | Impressions | CTR | Avg position | Position change |
| --- | ---: | ---: | ---: | ---: | --- |
`;

  for (const r of summaryRows) {
    md += `| ${r.area} | ${r.clicks} | ${r.impressions} | ${(r.ctr * 100).toFixed(2)}% | ${r.avgPosition?.toFixed(1) ?? '—'} | ${r.positionChange} |\n`;
  }

  md += `\n_${POSITION_CHANGE_NOTE}_\n`;

  if (regionRows.length > 0) {
    md += `\n## Regions\n\n| Region | Clicks | Impressions | CTR | Avg position | Position change |\n| --- | ---: | ---: | ---: | ---: | --- |\n`;
    for (const r of regionRows) {
      md += `| ${r.region} | ${r.clicks} | ${r.impressions} | ${(r.ctr * 100).toFixed(2)}% | ${r.avgPosition?.toFixed(1) ?? '—'} | ${r.positionChange} |\n`;
    }
    md += `\n_${POSITION_CHANGE_NOTE}_\n`;

    md += `\n### Top queries by region\n\n`;
    for (const town of regionTowns) {
      if (town.slug === 'uk-wide') continue;
      const tops = topQueriesForTown(currentRows, town, 5);
      md += `#### ${town.name}\n\n`;
      if (tops.length === 0) {
        md += `_No matching queries this period._\n\n`;
        continue;
      }
      md += `| Query | Impressions | Position | Ranking URL |\n| --- | ---: | ---: | --- |\n`;
      for (const t of tops) {
        md += `| ${t.query.replace(/\|/g, '\\|')} | ${t.impressions} | ${t.position.toFixed(1)} | ${t.page} |\n`;
      }
      md += `\n`;
    }
  }

  md += `\n## Top queries by area\n\n`;
  for (const town of areaTowns) {
    const tops = topQueriesForTown(currentRows, town, 5);
    md += `### ${town.name}\n\n`;
    if (tops.length === 0) {
      md += `_No matching queries this period._\n\n`;
      continue;
    }
    md += `| Query | Impressions | Position | Ranking URL |\n| --- | ---: | ---: | --- |\n`;
    for (const t of tops) {
      md += `| ${t.query.replace(/\|/g, '\\|')} | ${t.impressions} | ${t.position.toFixed(1)} | ${t.page} |\n`;
    }
    md += `\n`;
  }

  md += `## Location pages (/locations/*)\n\n`;
  md += `| Location URL | Clicks | Impressions | Avg position |\n| --- | ---: | ---: | ---: |\n`;
  for (const town of towns) {
    const key = normalizeForCompare(town.pageUrl);
    const agg = pageAgg.get(key) ?? { clicks: 0, impressions: 0, weightedPosition: 0 };
    const avg = weightedAvg(agg);
    md += `| ${town.pageUrl} | ${agg.clicks} | ${agg.impressions} | ${avg?.toFixed(1) ?? '—'} |\n`;
  }

  md += `\n## Flags\n\n`;
  const flagBlocks = [
    renderFlagSection('Wrong URL', flags.wrongUrl, flagLimit),
    renderFlagSection('Striking distance', flags.strikingDistance, flagLimit),
    renderFlagSection('Competing pages', flags.competingPages, flagLimit),
    renderFlagSection('Near me', flags.nearMe, flagLimit),
    renderFlagSection('Zero impressions', flags.zeroImpressions, flagLimit),
  ].filter(Boolean);

  if (flagBlocks.length === 0) {
    md += `_No flags._\n`;
  } else {
    md += flagBlocks.join('');
  }

  if (flags.competingSummaryByTown.size > 0) {
    md += `### Competing pages summary\n\n`;
    for (const town of towns) {
      const summary = flags.competingSummaryByTown.get(town.slug);
      if (!summary) continue;
      const urlList = [...summary.urls].slice(0, 8).join(', ');
      md += `- **${town.name}**: ${summary.queryCount} queries overlap on ${summary.urls.size} URL(s) — ${urlList}\n`;
    }
    md += `\n`;
  }

  return md;
}
