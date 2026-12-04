import type { Request, Response, RequestHandler } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const methodNotAllowedJson = {
  jsonrpc: '2.0',
  error: { code: -32000, message: 'Method not allowed.' },
  id: null,
};

export function createMcpHttpHandlers(createServer: () => McpServer): {
  post: RequestHandler;
  get: RequestHandler;
  delete: RequestHandler;
} {
  const post: RequestHandler = async (req, res) => {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    try {
      await server.connect(transport);
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error('MCP POST error:', error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        });
      }
    }
  };

  const methodNotAllowed: RequestHandler = (_req, res) => {
    res.status(405).json(methodNotAllowedJson);
  };

  return { post, get: methodNotAllowed, delete: methodNotAllowed };
}
