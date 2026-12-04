import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { gscPropertySchema, sanitizeEnvString, siteOriginFromGsc } from './lib/gscProperty.js';

const siteEntrySchema = z.object({
  id: z.string().min(1).regex(/^[a-z][a-z0-9_-]*$/),
  displayName: z.string().min(1),
  baseUrl: z.string().url(),
  sitemapUrl: z.string().url(),
  gscProperty: gscPropertySchema,
  ga4PropertyId: z.string().min(1).optional(),
  businessType: z.string().optional(),
  location: z.string().optional(),
  towns: z.array(z.string()).default([]),
  competitors: z.array(z.string()).default([]),
  websiteRepo: z.string().optional(),
  ga4PhoneEvent: z.string().optional(),
  ga4FormEvent: z.string().optional(),
});

export type SiteConfig = z.infer<typeof siteEntrySchema>;

export type SiteIntegrations = {
  gsc: boolean;
  ga4: boolean;
  local: boolean;
};

export type SiteRegistry = {
  sites: Map<string, SiteConfig>;
  defaultSiteId: string;
  siteIds: string[];
};

const sitesJsonSchema = z.array(siteEntrySchema).min(1);

function optionalEnvString(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const raw = env[key];
  if (raw === undefined || raw === null || raw === '') return undefined;
  return sanitizeEnvString(raw);
}

function primarySiteFromEnv(env: NodeJS.ProcessEnv): SiteConfig | null {
  const gscProperty = optionalEnvString(env, 'GSC_SITE_URL');
  if (!gscProperty) return null;

  const id = optionalEnvString(env, 'DEFAULT_SITE_ID') ?? 'default';
  const baseUrl =
    optionalEnvString(env, 'SITE_ORIGIN') ?? siteOriginFromGsc(gscProperty);
  const displayName = optionalEnvString(env, 'SITE_DISPLAY_NAME') ?? id;

  return siteEntrySchema.parse({
    id,
    displayName,
    baseUrl,
    sitemapUrl: `${baseUrl.replace(/\/$/, '')}/sitemap.xml`,
    gscProperty,
    ga4PropertyId: optionalEnvString(env, 'GA4_PROPERTY_ID'),
    businessType: optionalEnvString(env, 'SITE_BUSINESS_TYPE'),
    location: optionalEnvString(env, 'SITE_LOCATION'),
    towns: optionalEnvString(env, 'SITE_TOWNS')
      ?.split(',')
      .map((t) => t.trim())
      .filter(Boolean) ?? [],
    competitors: optionalEnvString(env, 'SITE_COMPETITORS')
      ?.split(',')
      .map((t) => t.trim())
      .filter(Boolean) ?? [],
    websiteRepo: optionalEnvString(env, 'WEBSITE_REPO'),
    ga4PhoneEvent: optionalEnvString(env, 'GA4_PHONE_EVENT'),
    ga4FormEvent: optionalEnvString(env, 'GA4_FORM_EVENT'),
  });
}

function registryFromEnv(env: NodeJS.ProcessEnv): SiteRegistry {
  const primary = primarySiteFromEnv(env);
  if (!primary) {
    throw new Error(
      'No sites configured. Set GSC_SITE_URL (and related env vars), SEO_SITES_JSON, or SEO_SITES_FILE — see README and .env.example.',
    );
  }

  const sites = new Map([[primary.id, primary]]);
  const defaultSiteId = optionalEnvString(env, 'DEFAULT_SITE_ID') ?? primary.id;

  return { sites, defaultSiteId, siteIds: [...sites.keys()] };
}

function registryFromJson(env: NodeJS.ProcessEnv, json: string): SiteRegistry {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Site configuration JSON is not valid JSON');
  }
  const sitesList = sitesJsonSchema.parse(parsed);
  const sites = new Map(sitesList.map((s) => [s.id, s]));
  const defaultSiteId =
    optionalEnvString(env, 'DEFAULT_SITE_ID') ?? sitesList[0]!.id;
  if (!sites.has(defaultSiteId)) {
    throw new Error(`DEFAULT_SITE_ID "${defaultSiteId}" is not listed in site configuration`);
  }
  return { sites, defaultSiteId, siteIds: [...sites.keys()] };
}

function resolveSitesJsonString(env: NodeJS.ProcessEnv): string | undefined {
  const inline = optionalEnvString(env, 'SEO_SITES_JSON');
  if (inline) return inline;

  const file = optionalEnvString(env, 'SEO_SITES_FILE');
  if (!file) return undefined;

  const path = resolve(process.cwd(), file);
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new Error(`SEO_SITES_FILE is not readable: ${file}`);
  }
}

export function loadSiteRegistry(env: NodeJS.ProcessEnv = process.env): SiteRegistry {
  const json = resolveSitesJsonString(env);
  if (json) return registryFromJson(env, json);
  return registryFromEnv(env);
}

export function getSite(registry: SiteRegistry, siteId?: string): SiteConfig {
  const id = siteId ?? registry.defaultSiteId;
  const site = registry.sites.get(id);
  if (!site) {
    throw new Error(`Unknown site "${id}". Call list_sites for configured site ids.`);
  }
  return site;
}

export function siteIntegrations(site: SiteConfig): SiteIntegrations {
  return {
    gsc: Boolean(site.gscProperty),
    ga4: Boolean(site.ga4PropertyId),
    local: Boolean(site.gscProperty && (site.location || site.towns.length > 0)),
  };
}

export type SiteListEntry = {
  id: string;
  displayName: string;
  baseUrl: string;
  integrations: SiteIntegrations;
};

export function listSitesForMcp(
  registry: SiteRegistry,
  serviceAccountEmail: string | null,
): {
  defaultSiteId: string;
  googleServiceAccountEmail: string | null;
  sites: SiteListEntry[];
} {
  return {
    defaultSiteId: registry.defaultSiteId,
    googleServiceAccountEmail: serviceAccountEmail,
    sites: registry.siteIds.map((id) => {
      const site = registry.sites.get(id)!;
      return {
        id: site.id,
        displayName: site.displayName,
        baseUrl: site.baseUrl,
        integrations: siteIntegrations(site),
      };
    }),
  };
}