import { parseSitemapUrls, type FetchFn } from '../services/crawl.js';

function isRootPath(pathname: string): boolean {
  return pathname === '/' || pathname === '';
}

/** Homepage URL for GSC inspection — prefer configured www origin or sitemap www root. */
export async function resolveHomepageInspectUrl(
  siteOrigin: string,
  fetchFn: FetchFn,
): Promise<string> {
  const normalizedOrigin = siteOrigin.replace(/\/$/, '');
  try {
    const parsed = new URL(normalizedOrigin);
    if (parsed.hostname.startsWith('www.')) {
      return `${normalizedOrigin}/`;
    }
  } catch {
    return `${normalizedOrigin}/`;
  }

  try {
    const sitemapUrl = `${normalizedOrigin}/sitemap.xml`;
    const urls = await parseSitemapUrls(fetchFn, sitemapUrl);
    const rootUrls = urls.filter((u) => {
      try {
        return isRootPath(new URL(u).pathname);
      } catch {
        return false;
      }
    });
    const wwwHome = rootUrls.find((u) => {
      try {
        return new URL(u).hostname.startsWith('www.');
      } catch {
        return false;
      }
    });
    if (wwwHome) return wwwHome.endsWith('/') ? wwwHome : `${wwwHome}/`;
    if (rootUrls[0]) return rootUrls[0].endsWith('/') ? rootUrls[0] : `${rootUrls[0]}/`;
  } catch {
    // fall through to site origin
  }

  return `${normalizedOrigin}/`;
}
