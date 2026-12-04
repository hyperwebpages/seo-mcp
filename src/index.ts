import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import type { Request, Response, NextFunction } from 'express';
import { loadConfig, mergeSiteIntoConfig, sanitizeEnvString } from './config.js';
import { createGoogleClients } from './services/googleAuth.js';
import { createMcpServer } from './mcp/createServer.js';
import { createMcpHttpHandlers } from './http/mcpTransport.js';
import { generateSeoReport } from './services/report.js';

const cfg = loadConfig();
let googleClients: ReturnType<typeof createGoogleClients> | null = null;

function getClients() {
  if (!googleClients) {
    googleClients = createGoogleClients(cfg);
  }
  return googleClients;
}

const allowedHosts =
  process.env.ALLOWED_HOSTS?.split(',')
    .map((h) => sanitizeEnvString(h.trim()))
    .filter(Boolean) ??
  (cfg.seoMcpHost ? [cfg.seoMcpHost] : undefined);

const app = createMcpExpressApp({
  host: cfg.host,
  allowedHosts,
});

if (cfg.trustProxy) {
  app.set('trust proxy', 1);
}

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'seo-mcp',
    version: cfg.appVersion,
    commit: cfg.commitSha,
  });
});

function secretGate(req: Request, res: Response, next: NextFunction) {
  const secret = req.params.secret;
  if (secret !== cfg.mcpSecret) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  next();
}

const mcpHandlers = createMcpHttpHandlers(() =>
  createMcpServer({ cfg, getClients, fetchFn: fetch }),
);

app.post('/:secret/mcp', secretGate, mcpHandlers.post);
app.get('/:secret/mcp', secretGate, mcpHandlers.get);
app.delete('/:secret/mcp', secretGate, mcpHandlers.delete);

app.post('/:secret/run-report', secretGate, async (req, res) => {
  try {
    const days = Number(req.body?.days ?? 28);
    const siteId =
      typeof req.body?.site === 'string' ? req.body.site : cfg.siteRegistry.defaultSiteId;
    const commitToGithub =
      req.body?.commitToGithub !== undefined ? Boolean(req.body.commitToGithub) : true;
    const mergedCfg = mergeSiteIntoConfig(
      { ...cfg, commitReportToGithub: Boolean(commitToGithub) },
      siteId,
    );
    const markdown = await generateSeoReport(
      {
        clients: getClients(),
        cfg: mergedCfg,
        fetchFn: fetch,
        siteId,
      },
      { days },
    );
    res.json({ ok: true, days, markdownLength: markdown.length, markdown });
  } catch (error) {
    console.error('run-report failed:', error);
    res.status(500).json({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
});

app.listen(cfg.port, cfg.host, () => {
  console.log(`seo-mcp listening on http://${cfg.host}:${cfg.port}`);
  console.log(`MCP endpoint: POST /<MCP_SECRET>/mcp`);
  console.log(`Health: GET /health`);
  console.log(`Configured sites: ${cfg.siteRegistry.siteIds.join(', ')} (default: ${cfg.siteRegistry.defaultSiteId})`);
  if (cfg.serviceAccountClientEmail) {
    console.log(
      `Google service account (add as user in each site's Search Console / GA4): ${cfg.serviceAccountClientEmail}`,
    );
  } else {
    console.log('Google service account email: not configured (set GOOGLE_SERVICE_ACCOUNT_JSON)');
  }
});
