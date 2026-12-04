import type { GoogleClients } from './googleAuth.js';
import { dateRangeEndingToday, previousPeriodRange } from '../lib/dates.js';
import { takeTopByTraffic } from '../lib/gscRanking.js';
import {
  compareQueryPeriods,
  type GscMover as CompareGscMover,
} from '../lib/gscCompare.js';
import { fetchSearchAnalyticsAllRows } from './gscFetch.js';

export type GscQueryRow = {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export type GscPageRow = {
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export type GscMover = CompareGscMover;

export type UrlInspectionResult = {
  url: string;
  verdict?: string;
  coverageState?: string;
  indexingState?: string;
  lastCrawlTime?: string;
  pageFetchState?: string;
  googleCanonical?: string;
  userCanonical?: string;
  referringUrls?: string[];
  raw?: unknown;
};

function mapQueryRow(row: {
  keys?: string[] | null;
  clicks?: number | null;
  impressions?: number | null;
  ctr?: number | null;
  position?: number | null;
}): GscQueryRow {
  return {
    query: row.keys?.[0] ?? '',
    clicks: row.clicks ?? 0,
    impressions: row.impressions ?? 0,
    ctr: row.ctr ?? 0,
    position: row.position ?? 0,
  };
}

function mapPageRow(row: {
  keys?: string[] | null;
  clicks?: number | null;
  impressions?: number | null;
  ctr?: number | null;
  position?: number | null;
}): GscPageRow {
  return {
    page: row.keys?.[0] ?? '',
    clicks: row.clicks ?? 0,
    impressions: row.impressions ?? 0,
    ctr: row.ctr ?? 0,
    position: row.position ?? 0,
  };
}

export async function gscTopQueries(
  clients: GoogleClients,
  siteUrl: string,
  days: number,
  limit: number,
): Promise<GscQueryRow[]> {
  const { start, end } = dateRangeEndingToday(days);
  const rows = await fetchSearchAnalyticsAllRows(clients, siteUrl, start, end, ['query']);
  const mapped = rows.map(mapQueryRow).filter((r) => r.query);
  return takeTopByTraffic(mapped, limit);
}

export async function gscPagePerformance(
  clients: GoogleClients,
  siteUrl: string,
  days: number,
  limit: number,
): Promise<GscPageRow[]> {
  const { start, end } = dateRangeEndingToday(days);
  const rows = await fetchSearchAnalyticsAllRows(clients, siteUrl, start, end, ['page']);
  const mapped = rows.map(mapPageRow).filter((r) => r.page);
  return takeTopByTraffic(mapped, limit);
}

export type GscPropertyTotals = {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export async function gscPropertyTotals(
  clients: GoogleClients,
  siteUrl: string,
  days: number,
): Promise<GscPropertyTotals> {
  const { start, end } = dateRangeEndingToday(days);
  const rows = await fetchSearchAnalyticsAllRows(clients, siteUrl, start, end, []);
  const row = rows[0];
  return {
    clicks: row?.clicks ?? 0,
    impressions: row?.impressions ?? 0,
    ctr: row?.ctr ?? 0,
    position: row?.position ?? 0,
  };
}

export async function gscComparePeriods(
  clients: GoogleClients,
  siteUrl: string,
  days: number,
  minImpressions = 10,
) {
  const currentRange = dateRangeEndingToday(days);
  const previousRange = previousPeriodRange(days);

  const fetchPeriod = async (start: string, end: string) => {
    const rows = await fetchSearchAnalyticsAllRows(clients, siteUrl, start, end, ['query']);
    return rows.map(mapQueryRow).filter((r) => r.query);
  };

  const [currentRows, previousRows] = await Promise.all([
    fetchPeriod(currentRange.start, currentRange.end),
    fetchPeriod(previousRange.start, previousRange.end),
  ]);

  return compareQueryPeriods(currentRows, previousRows, { minImpressions });
}

export async function gscInspectUrl(
  clients: GoogleClients,
  siteUrl: string,
  url: string,
): Promise<UrlInspectionResult> {
  const res = await clients.searchconsole.urlInspection.index.inspect({
    requestBody: {
      inspectionUrl: url,
      siteUrl,
    },
  });

  const result = res.data.inspectionResult;
  const indexStatus = result?.indexStatusResult;
  const referringRaw = indexStatus?.referringUrls;
  const referringUrls = Array.isArray(referringRaw)
    ? referringRaw.filter((u): u is string => typeof u === 'string' && u.length > 0)
    : undefined;

  return {
    url,
    verdict: indexStatus?.verdict ?? undefined,
    coverageState: indexStatus?.coverageState ?? undefined,
    indexingState: indexStatus?.indexingState ?? undefined,
    lastCrawlTime: indexStatus?.lastCrawlTime ?? undefined,
    pageFetchState: indexStatus?.pageFetchState ?? undefined,
    googleCanonical: indexStatus?.googleCanonical ?? undefined,
    userCanonical: indexStatus?.userCanonical ?? undefined,
    referringUrls: referringUrls?.length ? referringUrls : undefined,
    raw: result,
  };
}
