import { describe, expect, it, vi, afterEach } from 'vitest';
import { commitReportToGithub } from '../src/services/github.js';

describe('commitReportToGithub', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates a new file on seo-reports branch', async () => {
    const fetchMock = vi
      .fn()
      // branch exists check
      .mockResolvedValueOnce({ ok: true, status: 200 })
      // file get on branch
      .mockResolvedValueOnce({ ok: false, status: 404 })
      // put file
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ commit: { sha: 'abc' } }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const result = await commitReportToGithub('token', 'owner/repo', '# report', {
      branch: 'seo-reports',
    });
    expect(result.committed).toBe(true);
    expect(result.branch).toBe('seo-reports');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const putCall = fetchMock.mock.calls[2];
    expect(String(putCall[0])).toContain('/contents/seo/report.md');
    const putBody = JSON.parse(String(putCall[1]?.body));
    expect(putBody.branch).toBe('seo-reports');
  });

  it('creates branch from default when missing', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ default_branch: 'main' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ object: { sha: 'base-sha' } }),
      })
      .mockResolvedValueOnce({ ok: true, status: 201 })
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ commit: { sha: 'abc' } }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const result = await commitReportToGithub('token', 'owner/repo', '# report');
    expect(result.branch).toBe('seo-reports');
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});
