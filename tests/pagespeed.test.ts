import { describe, expect, it, vi, afterEach } from 'vitest';
import { runPageSpeed } from '../src/services/pagespeed.js';

describe('pagespeed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses lighthouse scores', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          lighthouseResult: {
            categories: { performance: { score: 0.82 } },
            audits: {
              'largest-contentful-paint': { numericValue: 2500 },
              'cumulative-layout-shift': { numericValue: 0.05 },
            },
          },
        }),
      }),
    );

    const result = await runPageSpeed('https://example.com', 'mobile', 'key');
    expect(result.performanceScore).toBe(82);
    expect(result.lcpMs).toBe(2500);
  });
});
