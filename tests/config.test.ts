import { describe, expect, it } from 'vitest';
import { loadConfig, sanitizeEnvString, siteOriginFromGsc } from '../src/config.js';

describe('loadConfig', () => {
  it('accepts sc-domain GSC properties and derives site origin', () => {
    const cfg = loadConfig({
      MCP_SECRET: 'x'.repeat(20),
      GSC_SITE_URL: 'sc-domain:example.com',
      GA4_PROPERTY_ID: '123456789',
      WEBSITE_REPO: 'org/example-site',
    });
    expect(cfg.gscSiteUrl).toBe('sc-domain:example.com');
    expect(cfg.siteOrigin).toBe('https://example.com');
    expect(cfg.ga4PhoneEvent).toBe('phone_click');
    expect(cfg.websiteRepo).toBe('org/example-site');
    expect(cfg.commitReportToGithub).toBe(true);
  });

  it('strips inline env_file comments from host-like values', () => {
    const cfg = loadConfig({
      MCP_SECRET: 'x'.repeat(20),
      GSC_SITE_URL: 'sc-domain:example.com',
      SEO_MCP_HOST: 'seo-mcp.example.com # pragma: allowlist secret',
      ALLOWED_HOSTS: 'seo-mcp.example.com # pragma: allowlist secret',
    });
    expect(cfg.seoMcpHost).toBe('seo-mcp.example.com');
  });
});

describe('sanitizeEnvString', () => {
  it('removes trailing comment', () => {
    expect(sanitizeEnvString('host.example.com # comment')).toBe('host.example.com');
  });
});

describe('siteOriginFromGsc', () => {
  it('maps URL-prefix properties', () => {
    expect(siteOriginFromGsc('https://example.com/')).toBe('https://example.com');
  });
});
