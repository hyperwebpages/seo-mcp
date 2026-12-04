export type PageSpeedStrategy = 'mobile' | 'desktop';

export type PageSpeedResult = {
  url: string;
  strategy: PageSpeedStrategy;
  performanceScore: number | null;
  lcpMs: number | null;
  cls: number | null;
  inpMs: number | null;
  fcpMs: number | null;
  ttfbMs: number | null;
  opportunities: Array<{ title: string; description?: string }>;
};

type LighthouseAudit = { title?: string; description?: string; score?: number | null };

export async function runPageSpeed(
  url: string,
  strategy: PageSpeedStrategy,
  apiKey?: string,
): Promise<PageSpeedResult> {
  const params = new URLSearchParams({
    url,
    strategy,
    category: 'performance',
  });
  if (apiKey) {
    params.set('key', apiKey);
  }

  const endpoint = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params.toString()}`;
  const res = await fetch(endpoint);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`PageSpeed API error ${res.status}: ${text.slice(0, 500)}`);
  }

  const data = (await res.json()) as {
    lighthouseResult?: {
      categories?: { performance?: { score?: number } };
      audits?: Record<
        string,
        { numericValue?: number; title?: string; description?: string; score?: number | null }
      >;
    };
  };

  const lh = data.lighthouseResult;
  const audits = lh?.audits ?? {};
  const opportunities = Object.values(audits)
    .filter((a): a is LighthouseAudit & { score: number | null } => typeof a === 'object' && a !== null)
    .filter((a) => a.score !== null && a.score !== undefined && a.score < 0.9)
    .slice(0, 8)
    .map((a) => ({ title: a.title ?? 'Opportunity', description: a.description }));

  return {
    url,
    strategy,
    performanceScore:
      lh?.categories?.performance?.score !== undefined
        ? Math.round((lh.categories.performance.score ?? 0) * 100)
        : null,
    lcpMs: audits['largest-contentful-paint']?.numericValue ?? null,
    cls: audits['cumulative-layout-shift']?.numericValue ?? null,
    inpMs: audits['interaction-to-next-paint']?.numericValue ?? audits['experimental-interaction-to-next-paint']?.numericValue ?? null,
    fcpMs: audits['first-contentful-paint']?.numericValue ?? null,
    ttfbMs: audits['server-response-time']?.numericValue ?? null,
    opportunities,
  };
}
