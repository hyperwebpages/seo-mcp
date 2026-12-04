#!/usr/bin/env python3
"""Run on VPS (sources .env locally). Probes MCP tools; never prints secrets."""
import json
import os
import re
import subprocess
import sys
from urllib.parse import quote


ENV_PATH = os.environ.get("ENV_PATH", "/docker/seo-mcp/.env")


def load_env(path: str) -> dict[str, str]:
    out: dict[str, str] = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, _, v = line.partition("=")
            val = v.strip()
            if (val.startswith('"') and val.endswith('"')) or (val.startswith("'") and val.endswith("'")):
                val = val[1:-1]
            if k.strip() != "GOOGLE_SERVICE_ACCOUNT_JSON":
                val = re.sub(r"\s+#.*$", "", val).strip()
            out[k.strip()] = val
    return out


def parse_sse_or_json(raw: str) -> dict:
    raw = raw.strip()
    if "data:" in raw:
        for line in raw.splitlines():
            if line.startswith("data:"):
                payload = line[5:].strip()
                if payload:
                    return json.loads(payload)
    return json.loads(raw)


def curl_mcp(url: str, session_id: str | None, body: dict) -> tuple[str | None, dict]:
    payload = json.dumps(body)
    cmd = [
        "curl",
        "-sS",
        "-D",
        "/tmp/mcp-probe-headers.txt",
        "-o",
        "/tmp/mcp-probe-body.txt",
        "-X",
        "POST",
        url,
        "-H",
        "Content-Type: application/json",
        "-H",
        "Accept: application/json, text/event-stream",
        "--data",
        payload,
    ]
    if session_id:
        cmd.extend(["-H", f"mcp-session-id: {session_id}"])
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    if proc.returncode != 0:
        return session_id, {"error": proc.stderr.strip()[:500]}
    headers = open("/tmp/mcp-probe-headers.txt", encoding="utf-8").read()
    sid = session_id
    for line in headers.splitlines():
        if line.lower().startswith("mcp-session-id:"):
            sid = line.split(":", 1)[1].strip()
            break
    body_text = open("/tmp/mcp-probe-body.txt", encoding="utf-8").read()
    try:
        return sid, parse_sse_or_json(body_text)
    except json.JSONDecodeError as e:
        return sid, {"error": f"JSON parse error: {e}", "body": body_text[:500]}


def tool_result_message(parsed: dict) -> tuple[bool, str]:
    if "error" in parsed and "jsonrpc" not in parsed:
        return False, str(parsed["error"])
    if "error" in parsed:
        err = parsed["error"]
        return False, err.get("message", str(err)) if isinstance(err, dict) else str(err)
    result = parsed.get("result")
    if not result:
        return False, json.dumps(parsed)[:500]
    if result.get("isError"):
        content = result.get("content") or []
        return False, content[0].get("text", str(content)) if content else str(result)
    content = result.get("content") or []
    if not content:
        return True, "empty content"
    text = content[0].get("text", "")
    try:
        data = json.loads(text)
        preview = json.dumps(data)[:200]
    except json.JSONDecodeError:
        preview = text[:200]
    return True, preview


def main() -> int:
    env = load_env(ENV_PATH)
    secret = env.get("MCP_SECRET", "").strip()
    host = env.get("SEO_MCP_HOST", "").strip().replace("https://", "").replace("http://", "").strip("/")
    if not secret or not host:
        print("FAIL env: MCP_SECRET or SEO_MCP_HOST missing in .env", file=sys.stderr)
        return 1

    sa = env.get("GOOGLE_SERVICE_ACCOUNT_JSON", "")
    try:
        if sa:
            json.loads(sa)
            print("service_account_json_parse=PASS detail=ok")
        else:
            print("service_account_json_parse=FAIL detail=not set")
    except json.JSONDecodeError as e:
        print(f"service_account_json_parse=FAIL detail={e}")
        return 1

    base = f"https://{host}/{quote(secret, safe='')}/mcp"
    init = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "live-probe", "version": "1.0.0"},
        },
    }
    sid, parsed = curl_mcp(base, None, init)
    if not sid:
        print(f"FAIL initialize: no session; {json.dumps(parsed)[:300]}")
        return 1

    curl_mcp(base, sid, {"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}})

    site_origin = env.get("SITE_ORIGIN", "").rstrip("/")
    if not site_origin:
        print("FAIL env: SITE_ORIGIN missing in .env", file=sys.stderr)
        return 1
    home = f"{site_origin}/"

    tools = [
        ("gsc_top_queries", {"days": 28, "limit": 5}),
        ("gsc_page_performance", {"days": 28, "limit": 5}),
        ("gsc_inspect_url", {"url": home}),
        ("ga4_landing_pages", {"days": 28}),
        ("ga4_conversions", {"days": 28}),
        ("pagespeed", {"url": home, "strategy": "mobile"}),
        ("crawl_site", {}),
    ]

    print("tool\tstatus\tdetail")
    failures = 0
    for i, (name, args) in enumerate(tools, start=2):
        _, parsed = curl_mcp(
            base,
            sid,
            {
                "jsonrpc": "2.0",
                "id": i,
                "method": "tools/call",
                "params": {"name": name, "arguments": args},
            },
        )
        ok, detail = tool_result_message(parsed)
        status = "PASS" if ok else "FAIL"
        if not ok:
            failures += 1
        detail = detail.replace("\n", " ").replace("\t", " ")[:400]
        print(f"{name}\t{status}\t{detail}")

    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
