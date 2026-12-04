import type { GoogleClients } from './googleAuth.js';
import { dateRangeEndingToday } from '../lib/dates.js';

export type Ga4LandingPageRow = {
  pagePath: string;
  sessions: number;
  engagementRate: number;
  keyEvents: number;
};

export type Ga4ConversionRow = {
  pagePath: string;
  phoneEvents: number;
  formEvents: number;
};

export type Ga4DataQuality = {
  note: string;
  ga4TotalSessions: number;
  gscClicksSamePeriod?: number;
  ratioToGscClicks?: number;
};

export const GA4_EMPTY_DATA_MESSAGE =
  'No GA4 data for this period. The property is configured but reported zero sessions — the site may not be sending measurement hits yet. Verify gtag/GTM on the live site and use GA4 DebugView.';

export type Ga4ToolStatus = 'ok' | 'empty';

export type Ga4LandingPagesResult = {
  status?: Ga4ToolStatus;
  message?: string;
  rows: Ga4LandingPageRow[];
  meta: {
    propertyId: string;
    startDate: string;
    endDate: string;
    totalSessions: number;
    totalKeyEvents: number;
    rowLimit: number;
    dimension: string;
    /** Event names that received keyEvents credit in this period (GA4 admin key-event marking). */
    keyEventsByEventName: Array<{ eventName: string; keyEvents: number }>;
  };
  dataQuality?: Ga4DataQuality;
};

export type Ga4ConversionsResult = {
  status?: Ga4ToolStatus;
  message?: string;
  rows: Ga4ConversionRow[];
  meta: {
    propertyId: string;
    startDate: string;
    endDate: string;
    phoneEventName: string;
    formEventName: string;
    phoneEventTotal: number;
    formEventTotal: number;
    totalSessions: number;
    /** Sample of other event names seen in the property (when configured events are missing). */
    sampleEventNames: Array<{ eventName: string; eventCount: number }>;
  };
  dataQuality?: Ga4DataQuality;
};

function propertyPath(propertyId: string): string {
  return propertyId.startsWith('properties/') ? propertyId : `properties/${propertyId}`;
}

/** Merge paths that differ only by trailing slash. */
export function normalizeLandingPageRows(
  rows: Array<{ pagePath: string; sessions: number; engagementRate: number; keyEvents: number }>,
): Ga4LandingPageRow[] {
  const byPath = new Map<string, Ga4LandingPageRow>();
  for (const row of rows) {
    const key = row.pagePath.replace(/\/$/, '') || '/';
    const existing = byPath.get(key);
    if (!existing) {
      byPath.set(key, { ...row, pagePath: key === '' ? '/' : key });
      continue;
    }
    const totalSessions = existing.sessions + row.sessions;
    const weightedEngagement =
      totalSessions > 0
        ? (existing.engagementRate * existing.sessions + row.engagementRate * row.sessions) /
          totalSessions
        : 0;
    byPath.set(key, {
      pagePath: existing.pagePath,
      sessions: totalSessions,
      engagementRate: weightedEngagement,
      keyEvents: existing.keyEvents + row.keyEvents,
    });
  }
  return [...byPath.values()].sort((a, b) => b.sessions - a.sessions);
}

async function runPropertyTotalSessions(
  clients: GoogleClients,
  propertyId: string,
  start: string,
  end: string,
): Promise<number> {
  const res = await clients.analyticsdata.properties.runReport({
    property: propertyPath(propertyId),
    requestBody: {
      dateRanges: [{ startDate: start, endDate: end }],
      metrics: [{ name: 'sessions' }],
    },
  });
  return Number(res.data.rows?.[0]?.metricValues?.[0]?.value ?? 0);
}

async function fetchKeyEventsByEventName(
  clients: GoogleClients,
  propertyId: string,
  start: string,
  end: string,
): Promise<Array<{ eventName: string; keyEvents: number }>> {
  const res = await clients.analyticsdata.properties.runReport({
    property: propertyPath(propertyId),
    requestBody: {
      dateRanges: [{ startDate: start, endDate: end }],
      dimensions: [{ name: 'eventName' }],
      metrics: [{ name: 'keyEvents' }],
      orderBys: [{ metric: { metricName: 'keyEvents' }, desc: true }],
      limit: '50',
    },
  });
  return (res.data.rows ?? [])
    .map((row) => ({
      eventName: row.dimensionValues?.[0]?.value ?? '',
      keyEvents: Number(row.metricValues?.[0]?.value ?? 0),
    }))
    .filter((r) => r.eventName && r.keyEvents > 0);
}

async function fetchTopEventNames(
  clients: GoogleClients,
  propertyId: string,
  start: string,
  end: string,
): Promise<Array<{ eventName: string; eventCount: number }>> {
  const res = await clients.analyticsdata.properties.runReport({
    property: propertyPath(propertyId),
    requestBody: {
      dateRanges: [{ startDate: start, endDate: end }],
      dimensions: [{ name: 'eventName' }],
      metrics: [{ name: 'eventCount' }],
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
      limit: '25',
    },
  });
  return (res.data.rows ?? []).map((row) => ({
    eventName: row.dimensionValues?.[0]?.value ?? '',
    eventCount: Number(row.metricValues?.[0]?.value ?? 0),
  }));
}

export function buildGa4DataQualityNote(
  totalSessions: number,
  gscClicks: number | undefined,
  days: number,
): Ga4DataQuality | undefined {
  if (gscClicks === undefined) return undefined;
  if (gscClicks <= 0) return undefined;
  const ratio = totalSessions / gscClicks;
  if (ratio >= 0.35) return undefined;
  return {
    note:
      `GA4 reports ${totalSessions} sessions over ${days} days while Search Console shows ${gscClicks} clicks in the same period. ` +
      'Large gaps often mean the GA4 tag is new, consent mode blocks measurement, the wrong GA4 property ID is configured, or key events are misconfigured in GA4 admin — not necessarily a bug in this tool.',
    ga4TotalSessions: totalSessions,
    gscClicksSamePeriod: gscClicks,
    ratioToGscClicks: Math.round(ratio * 100) / 100,
  };
}

const LANDING_ROW_LIMIT = 250;

function withEmptyGa4LandingState(result: Ga4LandingPagesResult): Ga4LandingPagesResult {
  if (result.meta.totalSessions === 0 && result.rows.length === 0) {
    return { ...result, status: 'empty', message: GA4_EMPTY_DATA_MESSAGE };
  }
  return { ...result, status: 'ok' };
}

function withEmptyGa4ConversionsState(result: Ga4ConversionsResult): Ga4ConversionsResult {
  if (result.meta.totalSessions === 0) {
    return { ...result, status: 'empty', message: GA4_EMPTY_DATA_MESSAGE };
  }
  return { ...result, status: 'ok' };
}

export async function ga4LandingPages(
  clients: GoogleClients,
  propertyId: string,
  days: number,
  options?: { gscClicksSamePeriod?: number },
): Promise<Ga4LandingPagesResult> {
  const { start, end } = dateRangeEndingToday(days);
  const res = await clients.analyticsdata.properties.runReport({
    property: propertyPath(propertyId),
    requestBody: {
      dateRanges: [{ startDate: start, endDate: end }],
      dimensions: [{ name: 'landingPage' }],
      metrics: [
        { name: 'sessions' },
        { name: 'engagementRate' },
        { name: 'keyEvents' },
      ],
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: String(LANDING_ROW_LIMIT),
    },
  });

  const rawRows = (res.data.rows ?? []).map((row) => ({
    pagePath: row.dimensionValues?.[0]?.value ?? '',
    sessions: Number(row.metricValues?.[0]?.value ?? 0),
    engagementRate: Number(row.metricValues?.[1]?.value ?? 0),
    keyEvents: Number(row.metricValues?.[2]?.value ?? 0),
  }));

  const rows = normalizeLandingPageRows(rawRows);
  const [totalSessions, keyEventsByEventName] = await Promise.all([
    runPropertyTotalSessions(clients, propertyId, start, end),
    fetchKeyEventsByEventName(clients, propertyId, start, end),
  ]);
  const totalKeyEvents = keyEventsByEventName.reduce((s, e) => s + e.keyEvents, 0);

  const dataQuality = buildGa4DataQualityNote(totalSessions, options?.gscClicksSamePeriod, days);

  return withEmptyGa4LandingState({
    rows,
    meta: {
      propertyId,
      startDate: start,
      endDate: end,
      totalSessions,
      totalKeyEvents,
      rowLimit: LANDING_ROW_LIMIT,
      dimension: 'landingPage',
      keyEventsByEventName,
    },
    dataQuality,
  });
}

export async function ga4Conversions(
  clients: GoogleClients,
  propertyId: string,
  days: number,
  phoneEvent: string,
  formEvent: string,
  options?: { gscClicksSamePeriod?: number },
): Promise<Ga4ConversionsResult> {
  if (!phoneEvent || !formEvent) {
    throw new Error('GA4_PHONE_EVENT and GA4_FORM_EVENT must be set for ga4_conversions');
  }

  const { start, end } = dateRangeEndingToday(days);

  const phoneRows = await clients.analyticsdata.properties.runReport({
    property: propertyPath(propertyId),
    requestBody: {
      dateRanges: [{ startDate: start, endDate: end }],
      dimensions: [{ name: 'landingPage' }],
      metrics: [{ name: 'eventCount' }],
      dimensionFilter: {
        filter: {
          fieldName: 'eventName',
          stringFilter: { matchType: 'EXACT', value: phoneEvent },
        },
      },
      limit: '100',
    },
  });

  const formRows = await clients.analyticsdata.properties.runReport({
    property: propertyPath(propertyId),
    requestBody: {
      dateRanges: [{ startDate: start, endDate: end }],
      dimensions: [{ name: 'landingPage' }],
      metrics: [{ name: 'eventCount' }],
      dimensionFilter: {
        filter: {
          fieldName: 'eventName',
          stringFilter: { matchType: 'EXACT', value: formEvent },
        },
      },
      limit: '100',
    },
  });

  const phoneMap = new Map<string, number>();
  for (const row of phoneRows.data.rows ?? []) {
    const path = row.dimensionValues?.[0]?.value ?? '';
    const key = path.replace(/\/$/, '') || '/';
    phoneMap.set(key, (phoneMap.get(key) ?? 0) + Number(row.metricValues?.[0]?.value ?? 0));
  }
  const formMap = new Map<string, number>();
  for (const row of formRows.data.rows ?? []) {
    const path = row.dimensionValues?.[0]?.value ?? '';
    const key = path.replace(/\/$/, '') || '/';
    formMap.set(key, (formMap.get(key) ?? 0) + Number(row.metricValues?.[0]?.value ?? 0));
  }

  const paths = new Set([...phoneMap.keys(), ...formMap.keys()]);
  const rows = [...paths]
    .filter(Boolean)
    .map((pagePath) => ({
      pagePath,
      phoneEvents: phoneMap.get(pagePath) ?? 0,
      formEvents: formMap.get(pagePath) ?? 0,
    }))
    .sort((a, b) => b.phoneEvents + b.formEvents - (a.phoneEvents + a.formEvents));

  const phoneEventTotal = [...phoneMap.values()].reduce((s, n) => s + n, 0);
  const formEventTotal = [...formMap.values()].reduce((s, n) => s + n, 0);

  const sampleEventNames =
    phoneEventTotal === 0 && formEventTotal === 0
      ? await fetchTopEventNames(clients, propertyId, start, end)
      : [];

  const totalSessions = await runPropertyTotalSessions(clients, propertyId, start, end);
  const dataQuality = buildGa4DataQualityNote(totalSessions, options?.gscClicksSamePeriod, days);

  return withEmptyGa4ConversionsState({
    rows,
    meta: {
      propertyId,
      startDate: start,
      endDate: end,
      phoneEventName: phoneEvent,
      formEventName: formEvent,
      phoneEventTotal,
      formEventTotal,
      totalSessions,
      sampleEventNames,
    },
    dataQuality,
  });
}
