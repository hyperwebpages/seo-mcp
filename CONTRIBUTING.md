# Contributing

Thanks for helping improve this MCP server.

## Before you open a PR

1. Run `npm test` and `npm run build`.
2. Keep changes focused; do not change MCP **tool names** or existing **environment variable names** without a maintainer discussion (downstream automations depend on them).
3. Never commit secrets, `.env`, or Google service account JSON files.

## Pull requests

- Use a clear title and describe what you tested.
- If you add env vars, update `.env.example` and the README env table.
- If you add or change MCP tools, update the README tool list.

## Issues

Use the GitHub issue templates for bugs and feature requests. Include your Node version, how you run the server (Docker or local), and redacted config (no `MCP_SECRET` or API keys).

## Code style

Match the existing TypeScript style: Zod for config validation, small service modules under `src/services/`, Vitest for tests.