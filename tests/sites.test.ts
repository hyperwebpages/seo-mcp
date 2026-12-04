import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadConfig } from '../src/config.js';
import { getSite, listSitesForMcp, loadSiteRegistry, siteIntegrations } from '../src/sites.js';

describe('site registry', () => {
  const baseEnv = {
    MCP_SECRET: 'x'.repeat(20),
    GSC_SITE_URL: 'sc-domain:example.com',
    GA4_PROPERTY_ID: '123456789',
    SITE_ORIGIN: 'https://www.example.com',
    SITE_DISPLAY_NAME: 'Example Site',
    SITE_LOCATION: 'Example Region',
    WEBSITE_REPO: 'org/example-site',
  };

  it('builds primary site from env', () => {
    const registry = loadSiteRegistry(baseEnv);
    expect(registry.defaultSiteId).toBe('default');
    const first = getSite(registry, 'default');
    expect(first.gscProperty).toBe('sc-domain:example.com');
    expect(first.ga4PropertyId).toBe('123456789');
    expect(first.displayName).toBe('Example Site');
  });

  it('respects DEFAULT_SITE_ID for single-site env', () => {
    const registry = loadSiteRegistry({ ...baseEnv, DEFAULT_SITE_ID: 'main' });
    expect(registry.defaultSiteId).toBe('main');
    expect(registry.siteIds).toEqual(['main']);
  });

  it('list_sites reports integrations and service account email', () => {
    const registry = loadSiteRegistry(baseEnv);
    const listed = listSitesForMcp(registry, 'seo-bot@project.iam.gserviceaccount.com');
    expect(listed.googleServiceAccountEmail).toBe('seo-bot@project.iam.gserviceaccount.com');
    const first = listed.sites.find((s) => s.id === 'default')!;
    expect(first.integrations).toEqual({ gsc: true, ga4: true, local: true });
  });

  it('loadConfig attaches registry and primary fields', () => {
    const cfg = loadConfig(baseEnv);
    expect(cfg.siteRegistry.siteIds).toContain('default');
    expect(cfg.gscSiteUrl).toBe('sc-domain:example.com');
    expect(cfg.websiteRepo).toBe('org/example-site');
  });

  it('loads SEO_SITES_JSON when set', () => {
    const registry = loadSiteRegistry({
      SEO_SITES_JSON: JSON.stringify([
        {
          id: 'alpha',
          displayName: 'Alpha',
          baseUrl: 'https://alpha.test',
          sitemapUrl: 'https://alpha.test/sitemap.xml',
          gscProperty: 'sc-domain:alpha.test',
          ga4PropertyId: '111',
        },
      ]),
    });
    expect(registry.siteIds).toEqual(['alpha']);
    expect(getSite(registry).displayName).toBe('Alpha');
  });

  it('loads SEO_SITES_FILE when set', () => {
    const dir = mkdtempSync(join(tmpdir(), 'seo-mcp-sites-'));
    const file = join(dir, 'sites.json');
    writeFileSync(
      file,
      JSON.stringify([
        {
          id: 'beta',
          displayName: 'Beta',
          baseUrl: 'https://beta.test',
          sitemapUrl: 'https://beta.test/sitemap.xml',
          gscProperty: 'sc-domain:beta.test',
        },
      ]),
    );
    const registry = loadSiteRegistry({ SEO_SITES_FILE: file });
    expect(registry.siteIds).toEqual(['beta']);
    expect(getSite(registry).displayName).toBe('Beta');
  });
});