#!/usr/bin/env bash
# Deploy seo-mcp to a VPS using SSH environment secrets (e.g. Cursor Cloud Agent secrets).
# Never prints secret values. Exits non-zero on any failure.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DEPLOY_DIR="${SEO_MCP_DEPLOY_DIR:-/docker/seo-mcp}"

require_env() {
  local name="$1"
  if [[ -z "${!name:-}" ]]; then
    echo "Missing required environment variable: ${name}" >&2
    exit 1
  fi
}

require_env VPS_SSH_HOST
require_env VPS_SSH_USER
require_env VPS_SSH_PRIVATE_KEY

git fetch origin main
EXPECTED_COMMIT="$(git rev-parse origin/main)"
echo "Expected commit on main: ${EXPECTED_COMMIT}"

if ! python3 -c "import paramiko" 2>/dev/null; then
  python3 -m pip install --user -q paramiko
fi

export DEPLOY_DIR EXPECTED_COMMIT
export SEO_MCP_HEALTH_HOST="${SEO_MCP_HEALTH_HOST:-}"
export PYTHONPATH="${ROOT}/scripts${PYTHONPATH:+:${PYTHONPATH}}"

python3 <<'PY'
import json
import os
import re
import sys
import textwrap
import time

import paramiko

from deploy_lib import (
    read_vps_health_host_script,
    redact_deploy_output,
    remote_deploy_script,
    resolve_health_host,
)


def normalize_key(raw: str) -> str:
    key = raw.strip()
    if "\\n" in key:
        key = key.replace("\\n", "\n")
    if "\n" not in key and "BEGIN OPENSSH PRIVATE KEY" in key:
        m = re.match(
            r"^(-----BEGIN OPENSSH PRIVATE KEY-----)\s*(.+?)\s*(-----END OPENSSH PRIVATE KEY-----)$",
            key,
        )
        if m:
            body = m.group(2).replace(" ", "")
            wrapped = "\n".join(textwrap.wrap(body, 70))
            key = f"{m.group(1)}\n{wrapped}\n{m.group(3)}\n"
    return key


def write_safe(stream, text: str) -> None:
    stream.write(redact_deploy_output(text))


def ssh_connect() -> paramiko.SSHClient:
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    pkey = paramiko.Ed25519Key.from_private_key(
        __import__("io").StringIO(normalize_key(os.environ["VPS_SSH_PRIVATE_KEY"])),
        password=os.environ.get("VPS_SSH_PASSPHRASE") or None,
    )
    client.connect(
        hostname=os.environ["VPS_SSH_HOST"],
        username=os.environ["VPS_SSH_USER"],
        pkey=pkey,
        timeout=30,
    )
    return client


def run_bash(client: paramiko.SSHClient, script: str, timeout: int = 900) -> tuple[int, str, str]:
    stdin, stdout, stderr = client.exec_command("bash -s", timeout=timeout)
    stdin.write(script.encode())
    stdin.channel.shutdown_write()
    out = stdout.read().decode()
    err = stderr.read().decode()
    code = stdout.channel.recv_exit_status()
    return code, out, err


deploy_dir = os.environ["DEPLOY_DIR"]
expected = os.environ["EXPECTED_COMMIT"]

client = ssh_connect()

code, out, err = run_bash(client, remote_deploy_script(deploy_dir))
write_safe(sys.stdout, out)
write_safe(sys.stderr, err)
if code != 0:
    client.close()
    sys.exit(code)

deployed = None
for line in out.splitlines():
    if line.startswith("deployed_commit="):
        deployed = line.split("=", 1)[1].strip()
        break

if deployed != expected:
    print(
        f"Remote git HEAD ({deployed}) does not match origin/main ({expected})",
        file=sys.stderr,
    )
    client.close()
    sys.exit(1)

print(f"Remote deploy synced to {deployed}")

vps_health_host = ""
code, host_out, host_err = run_bash(client, read_vps_health_host_script(deploy_dir), timeout=60)
if code == 0:
    vps_health_host = host_out.strip().splitlines()[-1].strip() if host_out.strip() else ""

health_host = resolve_health_host(os.environ.get("SEO_MCP_HEALTH_HOST"), vps_health_host)
if not health_host:
    print(
        "Could not resolve health hostname: set SEO_MCP_HEALTH_HOST in Cursor environment "
        "or SEO_MCP_HOST in VPS .env",
        file=sys.stderr,
    )
    client.close()
    sys.exit(1)

print(f"Health hostname: {health_host}")

health_url = f"https://{health_host}/health"
remote_health = f"""set -euo pipefail
curl -sS -w '\\nHTTP_CODE:%{{http_code}}' {health_url!r}
"""

time.sleep(8)
http_code = "000"
body = ""
for attempt in range(1, 6):
    code, h_out, h_err = run_bash(client, remote_health, timeout=120)
    write_safe(sys.stderr, h_err)
    http_code = "000"
    body_lines: list[str] = []
    for line in h_out.splitlines():
        if line.startswith("HTTP_CODE:"):
            http_code = line.split(":", 1)[1].strip()
        else:
            body_lines.append(line)
    body = "\n".join(body_lines).strip()
    if http_code == "200" and body:
        break
    if attempt < 5:
        time.sleep(5)

client.close()

health_path = "/tmp/seo-mcp-health.json"
if http_code != "200" or not body:
    print(f"Health check failed via VPS: HTTP {http_code}", file=sys.stderr)
    if body:
        print(body, file=sys.stderr)
    sys.exit(1)

with open(health_path, "w", encoding="utf-8") as f:
    f.write(body)

print(f"Health response: {body}")

try:
    health = json.loads(body)
except json.JSONDecodeError:
    print("Health response is not valid JSON", file=sys.stderr)
    sys.exit(1)

reported = health.get("commit", "")
if reported != expected:
    print(
        f"Health commit mismatch: reported={reported} expected={expected}",
        file=sys.stderr,
    )
    sys.exit(1)

if not health.get("ok"):
    print("Health JSON ok!=true", file=sys.stderr)
    sys.exit(1)

print(f"Deploy succeeded. commit={expected} health=200")
PY
