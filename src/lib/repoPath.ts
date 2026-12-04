/**
 * Maps a public page URL to a likely App Router file path in the Next.js website repo.
 */
export function urlToLikelyRepoPath(pageUrl: string, siteOrigin: string): string {
  let pathname: string;
  try {
    const origin = siteOrigin.replace(/\/$/, '');
    const url = new URL(pageUrl.startsWith('http') ? pageUrl : `${origin}${pageUrl.startsWith('/') ? '' : '/'}${pageUrl}`);
    pathname = url.pathname;
  } catch {
    return 'app/(unknown)/page.tsx';
  }

  if (pathname === '/' || pathname === '') {
    return 'app/page.tsx';
  }

  const segments = pathname.replace(/^\/|\/$/g, '').split('/');
  if (segments.length === 1) {
    return `app/${segments[0]}/page.tsx`;
  }
  return `app/${segments.join('/')}/page.tsx`;
}
