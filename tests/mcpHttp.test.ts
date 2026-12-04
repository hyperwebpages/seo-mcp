import { describe, expect, it } from 'vitest';
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createMcpHttpHandlers } from '../src/http/mcpTransport.js';

function createTestMcpServer() {
  const server = new McpServer({ name: 'test-seo-mcp', version: '0.0.0-test' });
  server.registerTool(
    'echo_ping',
    {
      description: 'Returns pong',
      inputSchema: {},
    },
    async () => ({
      content: [{ type: 'text' as const, text: 'pong' }],
    }),
  );
  return server;
}

function createTestApp() {
  const app = express();
  app.use(express.json());
  const handlers = createMcpHttpHandlers(createTestMcpServer);
  app.post('/mcp', handlers.post);
  app.get('/mcp', handlers.get);
  app.delete('/mcp', handlers.delete);
  return app;
}

const mcpHeaders = {
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
  'Mcp-Protocol-Version': '2025-03-26',
};

async function postToolsCall(
  app: express.Express,
  extraHeaders: Record<string, string> = {},
) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const server = app.listen(0, async () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('no port'));
        return;
      }
      try {
        const response = await fetch(`http://127.0.0.1:${addr.port}/mcp`, {
          method: 'POST',
          headers: { ...mcpHeaders, ...extraHeaders },
          body: JSON.stringify({
            jsonrpc: '2.0',
            method: 'tools/call',
            params: { name: 'echo_ping', arguments: {} },
            id: 42,
          }),
        });
        const body = await response.text();
        resolve({ status: response.status, body });
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

describe('stateless MCP HTTP transport', () => {
  it('tools/call with a stale Mcp-Session-Id header succeeds', async () => {
    const app = createTestApp();
    const { status, body } = await postToolsCall(app, {
      'Mcp-Session-Id': '00000000-0000-4000-8000-000000000000',
    });
    expect(status).toBe(200);
    expect(body).toContain('pong');
  });

  it('tools/call with no prior initialize succeeds', async () => {
    const app = createTestApp();
    const { status, body } = await postToolsCall(app);
    expect(status).toBe(200);
    expect(body).toContain('pong');
  });

  it('GET and DELETE on MCP path return 405', async () => {
    const app = createTestApp();
    await new Promise<void>((resolve, reject) => {
      const server = app.listen(0, async () => {
        const addr = server.address();
        if (!addr || typeof addr === 'string') {
          server.close();
          reject(new Error('no port'));
          return;
        }
        const base = `http://127.0.0.1:${addr.port}/mcp`;
        try {
          const getRes = await fetch(base, { method: 'GET' });
          expect(getRes.status).toBe(405);
          const delRes = await fetch(base, { method: 'DELETE' });
          expect(delRes.status).toBe(405);
          resolve();
        } catch (error) {
          reject(error);
        } finally {
          server.close();
        }
      });
    });
  });
});
