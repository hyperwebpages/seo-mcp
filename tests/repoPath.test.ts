import { describe, expect, it } from 'vitest';
import { urlToLikelyRepoPath } from '../src/lib/repoPath.js';

describe('urlToLikelyRepoPath', () => {
  it('maps root and nested paths', () => {
    expect(urlToLikelyRepoPath('https://example.com/', 'https://example.com')).toBe('app/page.tsx');
    expect(urlToLikelyRepoPath('https://example.com/services', 'https://example.com')).toBe(
      'app/services/page.tsx',
    );
  });
});
