import { z } from 'zod';
import { getSite, loadSiteRegistry, type SiteRegistry } from './sites.js';
import { sanitizeEnvString, siteOriginFromGsc, gscPropertySchema } from './lib/gscProperty.js';

const boolFromEnv = z
  .union([z.boolean(), z.string()])
  .transform((v) => v === true || v === 'true' || v === '1');

const optionalNonEmptyString = z.preprocess(
  (v) => (v === '' || v === undefined || v === null ? undefined : v),
  z.string().min(2).optional(),
);

const gscSiteUrlSchema = gscPropertySchema;

const configSchema = z.object({
  port: z.coerce.number().int().positive().default(3100),
  host: z.string().default('0.0.0.0'),
  mcpSecret: z.string().min(16, 'MCP_SECRET must be at least 16 characters'),
  gscSiteUrl: gscSiteUrlSchema.optional(),
  ga4PropertyId: z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? undefined : v),
    z.string().min(1).optional(),
  ),
  googleServiceAccountJson: optionalNonEmptyString,
  pagespeedApiKey: z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? undefined : v),
    z.string().optional(),
  ),
  siteOrigin: z.string().url().optional(),
  ga4PhoneEvent: z.string().default('phone_click'),
  ga4FormEvent: z.string().default('form_submit'),
  githubToken: z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? undefined : v),
    z.string().optional(),
  ),
  websiteRepo: z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? undefined : v),
    z.string().min(3).optional(),
  ),
  websiteReportBranch: z.string().default('seo-reports'),
  commitReportToGithub: boolFromEnv.default(true),
  enableGbpPerformance: boolFromEnv.default(false),
  enableBingBacklinks: boolFromEnv.default(false),
  commitSha: z.string().default('unknown'),
  appVersion: z.string().default('0.0.0'),
  trustProxy: boolFromEnv.default(true),
  seoMcpHost: z.string().optional(),
  siteRegistry: z.custom<SiteRegistry>(),
  serviceAccountClientEmail: z.string().email().nullable().default(null),
});

export type AppConfig = z.infer<typeof configSchema>;

export { sanitizeEnvString, siteOriginFromGsc } from './lib/gscProperty.js';

function cleanProcessEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const key of Object.keys(out)) {
    const v = out[key];
    if (typeof v === 'string' && key !== 'GOOGLE_SERVICE_ACCOUNT_JSON') {
      out[key] = sanitizeEnvString(v);
    }
  }
  return out;
}

export function mergeSiteIntoConfig(cfg: AppConfig, siteId: string): AppConfig {
  const site = getSite(cfg.siteRegistry, siteId);
  const websiteRepo =
    site.websiteRepo ??
    (siteId === cfg.siteRegistry.defaultSiteId ? cfg.websiteRepo : '');
  return {
    ...cfg,
    gscSiteUrl: site.gscProperty,
    siteOrigin: site.baseUrl,
    ga4PropertyId: site.ga4PropertyId,
    ga4PhoneEvent: site.ga4PhoneEvent ?? cfg.ga4PhoneEvent,
    ga4FormEvent: site.ga4FormEvent ?? cfg.ga4FormEvent,
    websiteRepo,
  };
}

function serviceAccountEmailFromJson(json: string | undefined): string | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as { client_email?: string };
    return typeof parsed.client_email === 'string' ? parsed.client_email : null;
  } catch {
    return null;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const e = cleanProcessEnv(env);
  const siteRegistry = loadSiteRegistry(e);
  const defaultSite = getSite(siteRegistry, siteRegistry.defaultSiteId);
  const parsed = configSchema.safeParse({
    port: e.PORT,
    host: e.HOST,
    mcpSecret: e.MCP_SECRET,
    gscSiteUrl: e.GSC_SITE_URL,
    ga4PropertyId: e.GA4_PROPERTY_ID,
    googleServiceAccountJson: e.GOOGLE_SERVICE_ACCOUNT_JSON,
    pagespeedApiKey: e.PAGESPEED_API_KEY,
    siteOrigin: e.SITE_ORIGIN,
    ga4PhoneEvent: e.GA4_PHONE_EVENT,
    ga4FormEvent: e.GA4_FORM_EVENT,
    githubToken: e.GITHUB_TOKEN,
    websiteRepo: e.WEBSITE_REPO,
    websiteReportBranch: e.WEBSITE_REPORT_BRANCH,
    commitReportToGithub: e.COMMIT_REPORT_TO_GITHUB,
    enableGbpPerformance: e.ENABLE_GBP_PERFORMANCE,
    enableBingBacklinks: e.ENABLE_BING_BACKLINKS,
    commitSha: e.COMMIT_SHA ?? e.GITHUB_SHA,
    appVersion: e.APP_VERSION ?? e.npm_package_version,
    trustProxy: e.TRUST_PROXY,
    seoMcpHost: e.SEO_MCP_HOST,
    siteRegistry,
    serviceAccountClientEmail: serviceAccountEmailFromJson(e.GOOGLE_SERVICE_ACCOUNT_JSON),
  });

  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${message}`);
  }

  const cfg = parsed.data;
  if (!cfg.gscSiteUrl) {
    cfg.gscSiteUrl = defaultSite.gscProperty;
  }
  if (!cfg.siteOrigin) {
    cfg.siteOrigin = defaultSite.baseUrl;
  }
  if (!cfg.ga4PropertyId && defaultSite.ga4PropertyId) {
    cfg.ga4PropertyId = defaultSite.ga4PropertyId;
  }
  return cfg;
}

export function requireGoogleCredentials(cfg: AppConfig): AppConfig & {
  googleServiceAccountJson: string;
} {
  if (!cfg.googleServiceAccountJson) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is required for this operation');
  }
  return cfg as AppConfig & { googleServiceAccountJson: string };
}
