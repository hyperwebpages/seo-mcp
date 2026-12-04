# Agent instructions — seo-mcp

## Local checks before opening or merging changes

```bash
npm test
npm run build
```

Run a secrets/PII scan before publishing (gitleaks, trufflehog, and grep for emails, tokens, customer domains). Never commit `.env`, service account JSON, or API keys.

## Optional VPS deploy

Self-hosters may use `./scripts/deploy.sh` when Cursor environment secrets (or equivalent) are set: `VPS_SSH_HOST`, `VPS_SSH_USER`, `VPS_SSH_PRIVATE_KEY`, and `VPS_SSH_PASSPHRASE` if the key is encrypted.

- Set `SEO_MCP_DEPLOY_DIR` on the agent or server (default `/docker/seo-mcp`) to the directory containing this repo and `.env` on the VPS.
- Set `SEO_MCP_GIT_SSH_ORIGIN` to the SSH `git@github.com:org/seo-mcp.git` URL if the VPS should pull from GitHub over SSH.
- Optional: `SEO_MCP_HEALTH_HOST` (same hostname as `SEO_MCP_HOST` on the VPS).
- **Never echo or log secret values** (SSH keys, passphrases, `.env` contents, tokens).

## Production `.env`

- **Never read, print, or commit** production `.env` on a server.
- **Do not change** live `.env` values unless the user explicitly asks.
- Google credentials may be empty until configured; the app should still serve `/health`.

## GitHub Actions

- **CI** (`.github/workflows/ci.yml`) should pass on PRs.
- **Deploy to VPS** is manual `workflow_dispatch` only when repository secrets are configured.