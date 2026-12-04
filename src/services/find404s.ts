import type { GoogleClients } from './googleAuth.js';
import { dateRangeEndingToday } from '../lib/dates.js';
import { fetchSearchAnalyticsAllRows } from './gscFetch.js';
import { gscInspectUrl } from './gsc.js';
import { parseSitemapUrls, type FetchFn } from './crawl.js';

const USER_AGENT = 'SEO-MCP/1.0 (find_404s; +https://github.com/hyperwebpages/seo-mcp)';
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECT_HOPS = 5;
const LIVE_CHECK_CONCURRENCY = 5;
const MAX_INSPECTIONS_PER_CALL = 100;
const INSPECTION_DELAY_MS = 120;

export type Find404sSource = 'gsc' | 'sitemap' | 'extra' | 'referrer';

export type Find404sOptions = {
  days?: number;
  inspect?: boolean;
  maxUrls?: number;
  extraUrls?: string[];
  fetchFn?: FetchFn;
};

export type RedirectHop = { url: string; status: number };

export type SuggestedTarget = {
  url: string;
  confidence: 'high' | 'medium' | 'low';
};

export type NotFoundEntry = {
  url: string;
  sources: Find404sSource[];
  finalStatus: number;
  chain: RedirectHop[];
  gscCoverageState?: string;
  pageFetchState?: string;
  lastCrawlTime?: string;
  referringUrls?: string[];
  suggestedTarget: SuggestedTarget | null;
};

export type RedirectProblem = {
  url: string;
  sources: Find404sSource[];
  issue: 'loop' | 'too_many_hops' | 'redirect_to_not_found' | 'fetch_error';
  chain: RedirectHop[];
  detail: string;
};

export type RedirectSuggestion = {
  from: string;
  to: string;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
};

export type NextJsRedirect = {
  source: string;
  destination: string;
  permanent: true;
};

export type Find404sResult = {
  site: string;
  days: number;
  summary: {
    candidates: number;
    checked: number;
    ok200: number;
    redirectsOk: number;
    notFound: number;
    redirectErrors: number;
    other: number;
    inspectionsRun: number;
  };
  notFound: NotFoundEntry[];
  redirectProblems: RedirectProblem[];
  redirectSuggestions: RedirectSuggestion[];
  export_redirects: NextJsRedirect[];
  externalReferrers: { url: string; referencedFrom: string }[];
};

type CandidateMeta = {
  url: string;
  sources: Set<Find404sSource>;
  gscImpressions: number;
};

type LiveCheckResult = {
  url: string;
  sources: Find404sSource[];
  chain: RedirectHop[];
  finalStatus: number;
  finalUrl: string;
  error?: string;
};

function siteHosts(baseUrl: string): { apex: string; withWww: string } {
  const host = new URL(baseUrl).hostname.toLowerCase();
  const apex = host.replace(/^www\./, '');
  return { apex, withWww: apex.startsWith('www.') ? apex : `www.${apex}` };
}

function isOnSiteDomain(url: string, baseUrl: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    const { apex } = siteHosts(baseUrl);
    return host === apex;
  } catch {
    return false;
  }
}

/** Dedupe key: apex host + decoded pathname (no trailing slash except root). */
function urlDedupeKey(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    let path = u.pathname || '/';
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    return `${host}${path}${u.search}`;
  } catch {
    return null;
  }
}

function preferCanonicalUrl(existing: string, incoming: string, baseUrl: string): string {
  const base = new URL(baseUrl);
  const preferWww = base.hostname.toLowerCase().startsWith('www.');
  const score = (u: string) => {
    try {
      const parsed = new URL(u);
      let s = 0;
      if (parsed.protocol === 'https:') s += 4;
      const hasWww = parsed.hostname.toLowerCase().startsWith('www.');
      if (preferWww === hasWww) s += 2;
      if (parsed.hostname.toLowerCase() === base.hostname.toLowerCase()) s += 1;
      return s;
    } catch {
      return -1;
    }
  };
  return score(incoming) > score(existing) ? incoming : existing;
}

function addCandidate(
  map: Map<string, CandidateMeta>,
  rawUrl: string,
  source: Find404sSource,
  baseUrl: string,
  gscImpressions = 0,
): void {
  const trimmed = rawUrl.trim();
  if (!trimmed || !isOnSiteDomain(trimmed, baseUrl)) return;
  const key = urlDedupeKey(trimmed);
  if (!key) return;
  const existing = map.get(key);
  if (existing) {
    existing.sources.add(source);
    existing.gscImpressions = Math.max(existing.gscImpressions, gscImpressions);
    existing.url = preferCanonicalUrl(existing.url, trimmed, baseUrl);
  } else {
    map.set(key, {
      url: trimmed,
      sources: new Set([source]),
      gscImpressions,
    });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(fetchFn: FetchFn, url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetchFn(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        ...(init.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function followRedirectChain(
  fetchFn: FetchFn,
  startUrl: string,
  maxHops = MAX_REDIRECT_HOPS,
): Promise<{ chain: RedirectHop[]; finalUrl: string; finalStatus: number; error?: string }> {
  const chain: RedirectHop[] = [];
  let current = startUrl;

  for (let hop = 0; hop <= maxHops; hop++) {
    try {
      const res = await fetchWithTimeout(fetchFn, current, { redirect: 'manual' });
      chain.push({ url: current, status: res.status });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          return { chain, finalUrl: current, finalStatus: res.status };
        }
        const next = new URL(location, current).href;
        if (chain.some((h) => h.url === next)) {
          return { chain, finalUrl: next, finalStatus: res.status, error: 'redirect_loop' };
        }
        current = next;
        if (hop === maxHops) {
          return { chain, finalUrl: current, finalStatus: res.status, error: 'too_many_hops' };
        }
        continue;
      }

      return { chain, finalUrl: current, finalStatus: res.status };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return {
        chain,
        finalUrl: current,
        finalStatus: 0,
        error: message.includes('abort') ? 'timeout' : message,
      };
    }
  }

  return { chain, finalUrl: current, finalStatus: 0, error: 'too_many_hops' };
}

async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;

  async function worker(): Promise<void> {
    while (index < items.length) {
      const i = index++;
      results[i] = await fn(items[i]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function tokenizePath(pathname: string): string[] {
  return pathname
    .toLowerCase()
    .split(/[/+_-]+/)
    .map((t) => decodeURIComponent(t).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const row = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) row[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = row[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return row[n];
}

function slugSimilarity(pathA: string, pathB: string): { score: number; reason: string } {
  const tokensA = tokenizePath(pathA);
  const tokensB = tokenizePath(pathB);
  if (tokensA.length === 0 || tokensB.length === 0) return { score: 0, reason: 'empty path' };

  const setB = new Set(tokensB);
  const overlap = tokensA.filter((t) => setB.has(t)).length;
  const overlapRatio = overlap / Math.max(tokensA.length, tokensB.length);

  const lastA = tokensA[tokensA.length - 1];
  const lastB = tokensB[tokensB.length - 1];
  const lastDist = levenshtein(lastA, lastB);
  const lastMax = Math.max(lastA.length, lastB.length, 1);
  const lastSim = 1 - lastDist / lastMax;

  const score = overlapRatio * 0.55 + lastSim * 0.45;
  return {
    score,
    reason: `token overlap ${overlap}/${Math.max(tokensA.length, tokensB.length)}, last segment ~${Math.round(lastSim * 100)}%`,
  };
}

function confidenceFromScore(score: number): 'high' | 'medium' | 'low' | null {
  if (score >= 0.72) return 'high';
  if (score >= 0.48) return 'medium';
  if (score >= 0.32) return 'low';
  return null;
}

export function suggestTargetFromSitemap(
  brokenUrl: string,
  sitemapUrls: string[],
  baseUrl: string,
): SuggestedTarget | null {
  let brokenPath: string;
  try {
    brokenPath = new URL(brokenUrl).pathname;
  } catch {
    return null;
  }

  let best: { url: string; score: number; reason: string } | null = null;
  for (const candidate of sitemapUrls) {
    if (!isOnSiteDomain(candidate, baseUrl)) continue;
    let candidatePath: string;
    try {
      candidatePath = new URL(candidate).pathname;
    } catch {
      continue;
    }
    if (candidatePath === brokenPath) continue;
    const { score, reason } = slugSimilarity(brokenPath, candidatePath);
    if (!best || score > best.score) {
      best = { url: candidate, score, reason };
    }
  }

  if (!best) return null;
  const confidence = confidenceFromScore(best.score);
  if (!confidence) return null;
  return { url: best.url, confidence };
}

function pathnameForNextRedirect(url: string): string {
  const u = new URL(url);
  const path = u.pathname || '/';
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

export async function find404s(
  clients: GoogleClients,
  site: { id: string; baseUrl: string; sitemapUrl: string; gscProperty: string },
  options: Find404sOptions = {},
): Promise<Find404sResult> {
  const days = options.days ?? 480;
  const inspect = options.inspect ?? true;
  const maxUrls = options.maxUrls ?? 300;
  const fetchFn = options.fetchFn ?? fetch;

  const candidates = new Map<string, CandidateMeta>();
  const externalReferrers: { url: string; referencedFrom: string }[] = [];

  const { start, end } = dateRangeEndingToday(days);
  const gscRows = await fetchSearchAnalyticsAllRows(
    clients,
    site.gscProperty,
    start,
    end,
    ['page'],
  );
  for (const row of gscRows) {
    const page = row.keys?.[0];
    if (page) addCandidate(candidates, page, 'gsc', site.baseUrl, row.impressions ?? 0);
  }

  let sitemapUrls: string[] = [];
  try {
    sitemapUrls = await parseSitemapUrls(fetchFn, site.sitemapUrl);
    for (const u of sitemapUrls) addCandidate(candidates, u, 'sitemap', site.baseUrl);
  } catch {
    sitemapUrls = [];
  }

  for (const u of options.extraUrls ?? []) {
    addCandidate(candidates, u, 'extra', site.baseUrl);
  }

  const sortedCandidates = [...candidates.values()].sort(
    (a, b) => b.gscImpressions - a.gscImpressions || a.url.localeCompare(b.url),
  );
  const toCheck = sortedCandidates.slice(0, maxUrls);

  const liveResults = await mapPool(toCheck, LIVE_CHECK_CONCURRENCY, async (meta) => {
    const followed = await followRedirectChain(fetchFn, meta.url);
    return {
      url: meta.url,
      sources: [...meta.sources],
      chain: followed.chain,
      finalStatus: followed.finalStatus,
      finalUrl: followed.finalUrl,
      error: followed.error,
    } satisfies LiveCheckResult;
  });

  let ok200 = 0;
  let redirectsOk = 0;
  let notFoundCount = 0;
  let redirectErrors = 0;
  let other = 0;

  const notFound: NotFoundEntry[] = [];
  const redirectProblems: RedirectProblem[] = [];
  const redirectSuggestions: RedirectSuggestion[] = [];

  const inspectionTargets: LiveCheckResult[] = [];

  for (const result of liveResults) {
    const hops = result.chain.length;
    const isRedirect = result.chain.some((h) => h.status >= 300 && h.status < 400);
    const endsNotFound = result.finalStatus === 404 || result.finalStatus === 410;

    if (result.error === 'redirect_loop') {
      redirectErrors++;
      redirectProblems.push({
        url: result.url,
        sources: result.sources,
        issue: 'loop',
        chain: result.chain,
        detail: 'Redirect loop detected',
      });
      inspectionTargets.push(result);
      continue;
    }

    if (result.error === 'too_many_hops' || hops > 3) {
      redirectErrors++;
      redirectProblems.push({
        url: result.url,
        sources: result.sources,
        issue: 'too_many_hops',
        chain: result.chain,
        detail: `Redirect chain length ${hops}`,
      });
      if (result.error || endsNotFound) inspectionTargets.push(result);
      continue;
    }

    if (result.error && result.finalStatus === 0) {
      redirectErrors++;
      redirectProblems.push({
        url: result.url,
        sources: result.sources,
        issue: 'fetch_error',
        chain: result.chain,
        detail: result.error,
      });
      inspectionTargets.push(result);
      continue;
    }

    if (isRedirect && endsNotFound) {
      redirectErrors++;
      redirectProblems.push({
        url: result.url,
        sources: result.sources,
        issue: 'redirect_to_not_found',
        chain: result.chain,
        detail: `Final status ${result.finalStatus} at ${result.finalUrl}`,
      });
      inspectionTargets.push(result);
      continue;
    }

    if (endsNotFound) {
      notFoundCount++;
      const suggestion = suggestTargetFromSitemap(result.url, sitemapUrls, site.baseUrl);
      notFound.push({
        url: result.url,
        sources: result.sources,
        finalStatus: result.finalStatus,
        chain: result.chain,
        suggestedTarget: suggestion,
      });
      if (suggestion) {
        redirectSuggestions.push({
          from: result.url,
          to: suggestion.url,
          confidence: suggestion.confidence,
          reason: 'sitemap slug similarity',
        });
      }
      inspectionTargets.push(result);
      continue;
    }

    if (isRedirect && result.finalStatus >= 200 && result.finalStatus < 300) {
      redirectsOk++;
      continue;
    }

    if (result.finalStatus >= 200 && result.finalStatus < 300) {
      ok200++;
      continue;
    }

    other++;
  }

  const inspectionByUrl = new Map<string, Awaited<ReturnType<typeof gscInspectUrl>>>();
  let inspectionsRun = 0;

  if (inspect && inspectionTargets.length > 0) {
    const capped = inspectionTargets.slice(0, MAX_INSPECTIONS_PER_CALL);
    for (const target of capped) {
      if (inspectionsRun > 0) await sleep(INSPECTION_DELAY_MS);
      const inspection = await gscInspectUrl(clients, site.gscProperty, target.url);
      inspectionByUrl.set(target.url, inspection);
      inspectionsRun++;

      for (const ref of inspection.referringUrls ?? []) {
        if (isOnSiteDomain(ref, site.baseUrl)) {
          addCandidate(candidates, ref, 'referrer', site.baseUrl);
        } else {
          externalReferrers.push({ url: ref, referencedFrom: target.url });
        }
      }
    }

    for (const entry of notFound) {
      const insp = inspectionByUrl.get(entry.url);
      if (!insp) continue;
      entry.gscCoverageState = insp.coverageState;
      entry.pageFetchState = insp.pageFetchState;
      entry.lastCrawlTime = insp.lastCrawlTime;
      entry.referringUrls = insp.referringUrls;
    }
  }

  const export_redirects: NextJsRedirect[] = redirectSuggestions
    .filter((s) => s.confidence === 'high' || s.confidence === 'medium')
    .map((s) => ({
      source: pathnameForNextRedirect(s.from),
      destination: pathnameForNextRedirect(s.to),
      permanent: true as const,
    }));

  return {
    site: site.id,
    days,
    summary: {
      candidates: candidates.size,
      checked: toCheck.length,
      ok200,
      redirectsOk,
      notFound: notFoundCount,
      redirectErrors,
      other,
      inspectionsRun,
    },
    notFound,
    redirectProblems,
    redirectSuggestions,
    export_redirects,
    externalReferrers,
  };
}
