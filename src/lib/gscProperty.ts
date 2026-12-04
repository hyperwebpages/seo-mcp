import { z } from 'zod';

/** Strip trailing inline comments from docker/env_file values (e.g. `# pragma: allowlist secret`). */
export function sanitizeEnvString(value: string): string {
  return value.replace(/\s+#.*$/, '').trim();
}

export function siteOriginFromGsc(gscSiteUrl: string): string {
  if (gscSiteUrl.startsWith('sc-domain:')) {
    const domain = gscSiteUrl.slice('sc-domain:'.length).replace(/^\/*/, '');
    return `https://${domain}`;
  }
  return gscSiteUrl.replace(/\/$/, '');
}

export const gscPropertySchema = z
  .string()
  .min(1)
  .refine(
    (value) => value.startsWith('sc-domain:') || z.string().url().safeParse(value).success,
    'GSC property must be a URL or sc-domain:example.com',
  );
