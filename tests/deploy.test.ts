import { describe, expect, it } from 'vitest';

describe('deploy_lib (via python)', () => {
  it('redacts tokens from git remote output', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const exec = promisify(execFile);
    const { stdout } = await exec('python3', [
      '-c',
      `from deploy_lib import redact_deploy_output; print(redact_deploy_output('https://x-access-token:ghs_secret@github.com/foo'))`,
    ], { cwd: '/workspace', env: { ...process.env, PYTHONPATH: '/workspace/scripts' } });
    expect(stdout).toContain('x-access-token:***@');
    expect(stdout).not.toContain('ghs_secret');
  });

  it('resolve_health_host prefers env then VPS', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const exec = promisify(execFile);
    const { stdout: a } = await exec('python3', [
      '-c',
      `from deploy_lib import resolve_health_host; print(resolve_health_host('mcp.example.com', 'other.example.com'))`,
    ], { cwd: '/workspace', env: { ...process.env, PYTHONPATH: '/workspace/scripts' } });
    expect(a.trim()).toBe('mcp.example.com');
    const { stdout: b } = await exec('python3', [
      '-c',
      `from deploy_lib import resolve_health_host; print(resolve_health_host('', 'mcp.example.com'))`,
    ], { cwd: '/workspace', env: { ...process.env, PYTHONPATH: '/workspace/scripts' } });
    expect(b.trim()).toBe('mcp.example.com');
  });

  it('origin_should_use_ssh detects https github remotes', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const exec = promisify(execFile);
    const { stdout } = await exec('python3', [
      '-c',
      `from deploy_lib import origin_should_use_ssh; print(origin_should_use_ssh('git@github.com:org/repo.git')); print(origin_should_use_ssh('https://github.com/org/repo'))`,
    ], { cwd: '/workspace', env: { ...process.env, PYTHONPATH: '/workspace/scripts' } });
    const lines = stdout.trim().split('\n');
    expect(lines[0]).toBe('False');
    expect(lines[1]).toBe('True');
  });
});
