import { describe, expect, it, vi } from 'vitest';
import { resolveHomepageInspectUrl } from '../src/lib/homepageUrl.js';

describe('resolveHomepageInspectUrl', () => {
  it('uses configured www site origin directly', async () => {
    const url = await resolveHomepageInspectUrl('https://www.example.com', vi.fn());
    expect(url).toBe('https://www.example.com/');
  });

  it('prefers www homepage from sitemap when site origin is non-www', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('sitemap.xml')) {
        return new Response(
          `<urlset><url><loc>https://www.example.com/</loc></url></urlset>`,
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    });
    const url = await resolveHomepageInspectUrl('https://example.com', fetchFn);
    expect(url).toBe('https://www.example.com/');
  });
});
