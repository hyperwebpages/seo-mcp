import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const scriptsDir = join(process.cwd(), 'scripts');
const exec = promisify(execFile);

async function runDeployLib(snippet: string): Promise<string> {
  const { stdout } = await exec('python3', ['-c', snippet], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH, PYTHONPATH: scriptsDir },
  });
  return stdout;
}

describe('deploy_lib (via python)', () => {
  it('redacts tokens from git remote output', async () => {
    const stdout = await runDeployLib(
      `from deploy_lib import redact_deploy_output; print(redact_deploy_output('https://x-access-token:ghs_secret@github.com/foo'))`,
    );
    expect(stdout).toContain('x-access-token:***@');
    expect(stdout).not.toContain('ghs_secret');
  });

  it('resolve_health_host prefers env then VPS', async () => {
    const a = await runDeployLib(
      `from deploy_lib import resolve_health_host; print(resolve_health_host('mcp.example.com', 'other.example.com'))`,
    );
    expect(a.trim()).toBe('mcp.example.com');
    const b = await runDeployLib(
      `from deploy_lib import resolve_health_host; print(resolve_health_host('', 'mcp.example.com'))`,
    );
    expect(b.trim()).toBe('mcp.example.com');
  });

  it('origin_should_use_ssh detects https github remotes', async () => {
    const stdout = await runDeployLib(
      `from deploy_lib import origin_should_use_ssh; print(origin_should_use_ssh('git@github.com:org/repo.git')); print(origin_should_use_ssh('https://github.com/org/repo'))`,
    );
    const lines = stdout.trim().split('\n');
    expect(lines[0]).toBe('False');
    expect(lines[1]).toBe('True');
  });
});