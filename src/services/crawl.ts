import * as cheerio from 'cheerio';

export type CrawlIssue = {
  type:
    | 'broken_link'
    | 'missing_title'
    | 'duplicate_title'
    | 'missing_meta_description'
    | 'duplicate_meta_description'
    | 'missing_h1'
    | 'missing_alt'
    | 'schema_error'
    | 'redirect_chain';
  pageUrl: string;
  detail: string;
};

export type CrawlReport = {
  pagesCrawled: number;
  issues: CrawlIssue[];
};

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const DEFAULT_MAX_PAGES = 75;

async function fetchText(fetchFn: FetchFn, url: string): Promise<{ finalUrl: string; html: string; status: number }> {
  const res = await fetchFn(url, { redirect: 'follow' });
  const html = await res.text();
  return { finalUrl: res.url, html, status: res.status };
}

async function fetchWithRedirectChain(
  fetchFn: FetchFn,
  url: string,
  maxHops = 10,
): Promise<{ finalUrl: string; html: string; status: number; chain: string[] }> {
  const chain: string[] = [url];
  let current = url;
  for (let i = 0; i < maxHops; i++) {
    const res = await fetchFn(current, { redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) break;
      const next = new URL(location, current).href;
      chain.push(next);
      current = next;
      continue;
    }
    const html = await res.text();
    return { finalUrl: current, html, status: res.status, chain };
  }
  const fallback = await fetchText(fetchFn, url);
  return { ...fallback, chain };
}

export async function parseSitemapUrls(fetchFn: FetchFn, sitemapUrl: string): Promise<string[]> {
  const { html, status } = await fetchText(fetchFn, sitemapUrl);
  if (status >= 400) {
    throw new Error(`Failed to fetch sitemap ${sitemapUrl}: HTTP ${status}`);
  }

  const $ = cheerio.load(html, { xmlMode: true });
  const locs = $('url > loc')
    .map((_, el) => $(el).text().trim())
    .get();

  if (locs.length > 0) {
    return locs;
  }

  const nested = $('sitemap > loc')
    .map((_, el) => $(el).text().trim())
    .get();

  const nestedUrls: string[] = [];
  for (const nestedUrl of nested.slice(0, 5)) {
    const inner = await parseSitemapUrls(fetchFn, nestedUrl);
    nestedUrls.push(...inner);
  }
  return nestedUrls;
}

function validateJsonLd(html: string, pageUrl: string, issues: CrawlIssue[]): void {
  const $ = cheerio.load(html);
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html()?.trim();
    if (!raw) return;
    try {
      JSON.parse(raw);
    } catch (e) {
      issues.push({
        type: 'schema_error',
        pageUrl,
        detail: `Invalid JSON-LD: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  });
}

function analyzePage(
  pageUrl: string,
  html: string,
  issues: CrawlIssue[],
  titleCounts: Map<string, string[]>,
  metaCounts: Map<string, string[]>,
): void {
  const $ = cheerio.load(html);
  const title = $('title').first().text().trim();
  if (!title) {
    issues.push({ type: 'missing_title', pageUrl, detail: 'No <title> element' });
  } else {
    const list = titleCounts.get(title) ?? [];
    list.push(pageUrl);
    titleCounts.set(title, list);
  }

  const metaDesc = $('meta[name="description"]').attr('content')?.trim();
  if (!metaDesc) {
    issues.push({ type: 'missing_meta_description', pageUrl, detail: 'Missing meta description' });
  } else {
    const list = metaCounts.get(metaDesc) ?? [];
    list.push(pageUrl);
    metaCounts.set(metaDesc, list);
  }

  if ($('h1').length === 0) {
    issues.push({ type: 'missing_h1', pageUrl, detail: 'No H1 heading' });
  }

  $('img').each((_, img) => {
    const alt = $(img).attr('alt');
    if (alt === undefined || alt.trim() === '') {
      issues.push({ type: 'missing_alt', pageUrl, detail: `Image missing alt: ${$(img).attr('src') ?? '(unknown)'}` });
    }
  });

  validateJsonLd(html, pageUrl, issues);

  $('a[href]').each((_, a) => {
    const href = $(a).attr('href');
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
  });
}

export type CrawlSiteOptions = {
  maxPages?: number;
  sitemapUrl?: string;
};

export async function crawlSite(
  siteOrigin: string,
  fetchFn: FetchFn = fetch,
  maxPagesOrOptions: number | CrawlSiteOptions = DEFAULT_MAX_PAGES,
): Promise<CrawlReport> {
  const origin = siteOrigin.replace(/\/$/, '');
  const options: CrawlSiteOptions =
    typeof maxPagesOrOptions === 'number' ? { maxPages: maxPagesOrOptions } : maxPagesOrOptions;
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  const sitemapUrl = options.sitemapUrl ?? `${origin}/sitemap.xml`;
  let urls = await parseSitemapUrls(fetchFn, sitemapUrl);
  if (urls.length === 0) {
    urls = [origin, `${origin}/`];
  }
  urls = [...new Set(urls)].slice(0, maxPages);

  const issues: CrawlIssue[] = [];
  const titleCounts = new Map<string, string[]>();
  const metaCounts = new Map<string, string[]>();

  for (const pageUrl of urls) {
    const { html, status, chain } = await fetchWithRedirectChain(fetchFn, pageUrl);
    if (chain.length > 2) {
      issues.push({
        type: 'redirect_chain',
        pageUrl,
        detail: chain.join(' → '),
      });
    }
    if (status >= 400) {
      issues.push({ type: 'broken_link', pageUrl, detail: `HTTP ${status}` });
      continue;
    }
    analyzePage(pageUrl, html, issues, titleCounts, metaCounts);

    const $ = cheerio.load(html);
    const links = $('a[href]')
      .map((_, a) => $(a).attr('href'))
      .get()
      .filter(Boolean)
      .map((href) => {
        try {
          return new URL(href!, pageUrl).href;
        } catch {
          return null;
        }
      })
      .filter((u): u is string => !!u && u.startsWith(origin));

    for (const link of [...new Set(links)].slice(0, 15)) {
      const head = await fetchFn(link, { method: 'HEAD' });
      if (head.status >= 400) {
        const get = await fetchFn(link);
        if (get.status >= 400) {
          issues.push({ type: 'broken_link', pageUrl, detail: `Broken outbound link ${link} (${get.status})` });
        }
      }
    }
  }

  for (const [title, pages] of titleCounts) {
    if (pages.length > 1) {
      for (const p of pages) {
        issues.push({
          type: 'duplicate_title',
          pageUrl: p,
          detail: `Duplicate title "${title}" on ${pages.length} pages`,
        });
      }
    }
  }

  for (const [meta, pages] of metaCounts) {
    if (pages.length > 1) {
      for (const p of pages) {
        issues.push({
          type: 'duplicate_meta_description',
          pageUrl: p,
          detail: `Duplicate meta description on ${pages.length} pages`,
        });
      }
    }
  }

  return { pagesCrawled: urls.length, issues };
}
