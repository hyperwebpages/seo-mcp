import * as z from 'zod';
import type { SiteRegistry } from '../sites.js';

export function siteIdField(registry: SiteRegistry) {
  const ids = registry.siteIds as [string, ...string[]];
  return z
    .enum(ids)
    .default(registry.defaultSiteId)
    .describe(`Site id (default \`${registry.defaultSiteId}\`). Call list_sites for options.`);
}

export function withSiteParam<T extends z.ZodRawShape>(
  registry: SiteRegistry,
  shape: T,
): T & { site: ReturnType<typeof siteIdField> } {
  return { ...shape, site: siteIdField(registry) };
}

/** Zod shape for `gsc_local_visibility` — shared with tests for JSON Schema parity. */
/** Zod shape for `find_404s` — shared with tests for JSON Schema parity. */
export const find404sInputSchema = {
  days: z
    .number()
    .int()
    .min(1)
    .max(480)
    .default(480)
    .describe('GSC Search Analytics lookback (max ~16 months)'),
  inspect: z
    .boolean()
    .default(true)
    .describe('Run URL Inspection API on 404/410 and redirect errors (capped per call)'),
  maxUrls: z
    .number()
    .int()
    .min(1)
    .max(2000)
    .default(300)
    .describe('Maximum candidate URLs to live-check'),
  extraUrls: z
    .array(z.string().url())
    .optional()
    .describe('Optional seed URLs to include in the candidate set'),
};

export const gscLocalVisibilityInputSchema = {
  days: z.number().int().min(1).max(90).default(28).describe('Number of days in the current GSC period'),
  locations: z
    .array(z.string())
    .optional()
    .describe('Optional town slugs; default loads /locations/* from sitemap'),
  minImpressions: z
    .number()
    .int()
    .min(0)
    .max(1000)
    .default(5)
    .describe('Minimum total query impressions for Wrong URL, Striking distance, and Near me flags'),
  flagLimit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .default(15)
    .describe('Maximum rows per flag subsection before overflow line'),
};
