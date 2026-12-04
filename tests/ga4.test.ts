import { describe, expect, it, vi } from 'vitest';
import {
  buildGa4DataQualityNote,
  GA4_EMPTY_DATA_MESSAGE,
  ga4Conversions,
  ga4LandingPages,
  normalizeLandingPageRows,
} from '../src/services/ga4.js';
import type { GoogleClients } from '../src/services/googleAuth.js';

function mockAnalyticsLanding(
  landingRows: Array<{ path: string; values: number[] }>,
  extras?: {
    totalSessions?: string;
    keyEventRows?: Array<{ name: string; keyEvents: number }>;
  },
): GoogleClients {
  const runReport = vi.fn().mockImplementation((req: { requestBody?: { dimensions?: { name: string }[]; metrics?: { name: string }[] } }) => {
    const dims = req.requestBody?.dimensions?.[0]?.name;
    const metrics = req.requestBody?.metrics?.map((m) => m.name) ?? [];

    if (metrics.length === 1 && metrics[0] === 'sessions' && !dims) {
      return Promise.resolve({
        data: {
          rows: [{ metricValues: [{ value: extras?.totalSessions ?? '4' }] }],
        },
      });
    }

    if (dims === 'eventName' && metrics[0] === 'keyEvents') {
      const rows = extras?.keyEventRows ?? [
        { name: 'page_view', keyEvents: 12 },
        { name: 'session_start', keyEvents: 4 },
      ];
      return Promise.resolve({
        data: {
          rows: rows.map((r) => ({
            dimensionValues: [{ value: r.name }],
            metricValues: [{ value: String(r.keyEvents) }],
          })),
        },
      });
    }

    return Promise.resolve({
      data: {
        rows: landingRows.map((r) => ({
          dimensionValues: [{ value: r.path }],
          metricValues: r.values.map((v) => ({ value: String(v) })),
        })),
      },
    });
  });
  return {
    analyticsdata: {
      properties: { runReport },
    },
  } as unknown as GoogleClients;
}

describe('normalizeLandingPageRows', () => {
  it('merges trailing slash variants', () => {
    const merged = normalizeLandingPageRows([
      { pagePath: '/', sessions: 2, engagementRate: 0.5, keyEvents: 6 },
      { pagePath: '', sessions: 2, engagementRate: 0.5, keyEvents: 6 },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].sessions).toBe(4);
  });
});

describe('buildGa4DataQualityNote', () => {
  it('warns when GA4 sessions are far below GSC clicks', () => {
    const note = buildGa4DataQualityNote(4, 31, 28);
    expect(note?.note).toMatch(/GA4 reports 4 sessions/);
    expect(note?.gscClicksSamePeriod).toBe(31);
  });

  it('stays silent when ratio is healthy', () => {
    expect(buildGa4DataQualityNote(20, 31, 28)).toBeUndefined();
  });
});

describe('ga4_landing_pages', () => {
  it('returns rows, meta, and dataQuality', async () => {
    const clients = mockAnalyticsLanding([{ path: '/', values: [120, 0.55, 4] }], {
      totalSessions: '120',
    });
    const result = await ga4LandingPages(clients, '123456789', 28, { gscClicksSamePeriod: 31 });
    expect(result.rows[0].sessions).toBe(120);
    expect(result.meta.propertyId).toBe('123456789');
    expect(result.meta.totalSessions).toBe(120);
    expect(result.meta.keyEventsByEventName.some((e) => e.eventName === 'page_view')).toBe(true);
    expect(result.dataQuality).toBeUndefined();
    expect(result.status).toBe('ok');
  });

  it('returns empty status when property has zero sessions', async () => {
    const clients = mockAnalyticsLanding([], { totalSessions: '0', keyEventRows: [] });
    const result = await ga4LandingPages(clients, '559375712', 28);
    expect(result.status).toBe('empty');
    expect(result.message).toBe(GA4_EMPTY_DATA_MESSAGE);
    expect(result.rows).toHaveLength(0);
  });

  it('flags low session volume vs GSC', async () => {
    const clients = mockAnalyticsLanding([{ path: '/', values: [4, 0.5, 12] }], {
      totalSessions: '4',
      keyEventRows: [
        { name: 'page_view', keyEvents: 12 },
        { name: 'session_start', keyEvents: 12 },
        { name: 'user_engagement', keyEvents: 12 },
      ],
    });
    const result = await ga4LandingPages(clients, '123456789', 28, { gscClicksSamePeriod: 31 });
    expect(result.dataQuality?.note).toMatch(/31 clicks/);
    expect(result.meta.keyEventsByEventName).toHaveLength(3);
  });
});

describe('ga4_conversions', () => {
  it('merges phone and form events by page', async () => {
    let call = 0;
    const runReport = vi.fn().mockImplementation(() => {
      call += 1;
      if (call === 3) {
        return Promise.resolve({
          data: { rows: [{ metricValues: [{ value: '10' }] }] },
        });
      }
      if (call === 1) {
        return Promise.resolve({
          data: {
            rows: [{ dimensionValues: [{ value: '/contact' }], metricValues: [{ value: '3' }] }],
          },
        });
      }
      if (call === 2) {
        return Promise.resolve({
          data: {
            rows: [{ dimensionValues: [{ value: '/contact' }], metricValues: [{ value: '2' }] }],
          },
        });
      }
      return Promise.resolve({ data: { rows: [] } });
    });
    const clients = {
      analyticsdata: { properties: { runReport } },
    } as unknown as GoogleClients;
    const result = await ga4Conversions(clients, '123', 28, 'phone_tap', 'form_submit');
    expect(result.rows[0].pagePath).toBe('/contact');
    expect(result.rows[0].phoneEvents).toBe(3);
    expect(result.rows[0].formEvents).toBe(2);
  });

  it('lists sample events when configured conversion events are missing', async () => {
    const runReport = vi.fn().mockImplementation((req: { requestBody?: { dimensionFilter?: unknown; metrics?: { name: string }[]; dimensions?: { name: string }[] } }) => {
      const metrics = req.requestBody?.metrics?.map((m) => m.name) ?? [];
      const dims = req.requestBody?.dimensions?.[0]?.name;
      if (req.requestBody?.dimensionFilter) {
        return Promise.resolve({ data: { rows: [] } });
      }
      if (metrics.length === 1 && metrics[0] === 'sessions' && !dims) {
        return Promise.resolve({ data: { rows: [{ metricValues: [{ value: '4' }] }] } });
      }
      if (dims === 'eventName') {
        return Promise.resolve({
          data: {
            rows: [
              { dimensionValues: [{ value: 'click' }], metricValues: [{ value: '9' }] },
              { dimensionValues: [{ value: 'page_view' }], metricValues: [{ value: '100' }] },
            ],
          },
        });
      }
      return Promise.resolve({ data: { rows: [] } });
    });
    const clients = {
      analyticsdata: { properties: { runReport } },
    } as unknown as GoogleClients;
    const result = await ga4Conversions(clients, '123', 28, 'phone_click', 'form_submit', {
      gscClicksSamePeriod: 40,
    });
    expect(result.meta.sampleEventNames.length).toBeGreaterThan(0);
    expect(result.dataQuality?.note).toMatch(/GA4 reports 4 sessions/);
  });

  it('returns empty status when property has zero sessions', async () => {
    const runReport = vi.fn().mockImplementation((req: { requestBody?: { dimensionFilter?: unknown; metrics?: { name: string }[]; dimensions?: { name: string }[] } }) => {
      const metrics = req.requestBody?.metrics?.map((m) => m.name) ?? [];
      const dims = req.requestBody?.dimensions?.[0]?.name;
      if (req.requestBody?.dimensionFilter) {
        return Promise.resolve({ data: { rows: [] } });
      }
      if (metrics.length === 1 && metrics[0] === 'sessions' && !dims) {
        return Promise.resolve({ data: { rows: [{ metricValues: [{ value: '0' }] }] } });
      }
      return Promise.resolve({ data: { rows: [] } });
    });
    const clients = {
      analyticsdata: { properties: { runReport } },
    } as unknown as GoogleClients;
    const result = await ga4Conversions(clients, '559375712', 28, 'phone_click', 'form_submit');
    expect(result.status).toBe('empty');
    expect(result.message).toBe(GA4_EMPTY_DATA_MESSAGE);
  });
});
