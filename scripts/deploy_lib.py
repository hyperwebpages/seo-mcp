"""Shared helpers for scripts/deploy.sh (testable, no secrets in logs)."""

from __future__ import annotations

import re

GITHUB_SSH_ORIGIN = "git@github.com:hyperwebpages/seo-mcp.git"

# Hostnames with a dot are valid; placeholder defaults must not be used for health checks.
INVALID_HEALTH_HOSTS = frozenset({"seo-mcp.example.com", ""})


def redact_deploy_output(text: str) -> str:
    """Remove embedded git credentials from remote command output."""
    text = re.sub(r"https://x-access-token:[^@\s]+@", "https://x-access-token:***@", text)
    text = re.sub(
        r"https://(?!x-access-token:\*\*\*@)[^@\s]+@github\.com",
        "https://***@github.com",
        text,
    )
    text = re.sub(r"ghs_[A-Za-z0-9_]+", "ghs_***", text)
    return text


def origin_should_use_ssh(origin_url: str | None) -> bool:
    if not origin_url:
        return True
    if origin_url.startswith("git@"):
        return False
    if "github.com" in origin_url and (
        origin_url.startswith("https://") or "x-access-token" in origin_url
    ):
        return True
    return False


def resolve_health_host(env_override: str | None, vps_host: str | None) -> str | None:
    candidate = (env_override or "").strip()
    if candidate and candidate not in INVALID_HEALTH_HOSTS:
        return candidate
    vps = (vps_host or "").strip().strip('"').strip("'")
    if vps and vps not in INVALID_HEALTH_HOSTS:
        return vps
    return None


def remote_deploy_script(deploy_dir: str, ssh_origin: str = GITHUB_SSH_ORIGIN) -> str:
    """Bash run on the VPS: ensure SSH origin, sync main, rebuild containers."""
    return f"""set -euo pipefail
cd {deploy_dir}
ORIGIN_URL="$(git remote get-url origin 2>/dev/null || true)"
switch_ssh() {{
  git remote set-url origin {ssh_origin!r}
  echo git_remote_switched=ssh
}}
if [[ "$ORIGIN_URL" == https://*github.com/* ]] || [[ "$ORIGIN_URL" == *x-access-token* ]] || [[ -z "$ORIGIN_URL" ]]; then
  switch_ssh
fi
if ! git fetch origin main; then
  switch_ssh
  git fetch origin main
fi
git reset --hard origin/main
export COMMIT_SHA="$(git rev-parse HEAD)"
export APP_VERSION="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' package.json | head -1)"
docker compose up -d --build
echo deployed_commit=${{COMMIT_SHA}}
"""


def read_vps_health_host_script(deploy_dir: str) -> str:
    """Print SEO_MCP_HOST=... from VPS .env only (no other variables)."""
    return f"""set -euo pipefail
cd {deploy_dir}
if [[ ! -f .env ]]; then
  exit 1
fi
grep -E '^SEO_MCP_HOST=' .env | head -1 | sed 's/^SEO_MCP_HOST=//' | sed 's/[[:space:]]#.*$//' | tr -d '\\"' | tr -d "'"
"""
