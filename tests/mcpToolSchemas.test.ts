import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { find404sInputSchema, gscLocalVisibilityInputSchema } from '../src/mcp/toolSchemas.js';

describe('find_404s input schema', () => {
  it('applies defaults for days, inspect, and maxUrls', () => {
    const parsed = z.object(find404sInputSchema).parse({});
    expect(parsed.days).toBe(480);
    expect(parsed.inspect).toBe(true);
    expect(parsed.maxUrls).toBe(300);
  });
});

describe('gsc_local_visibility input schema', () => {
  it('declares days, locations, minImpressions, and flagLimit', () => {
    const shape = z.object(gscLocalVisibilityInputSchema).shape;
    expect(Object.keys(shape).sort()).toEqual(['days', 'flagLimit', 'locations', 'minImpressions']);
  });

  it('applies defaults for minImpressions and flagLimit', () => {
    const parsed = z.object(gscLocalVisibilityInputSchema).parse({});
    expect(parsed.minImpressions).toBe(5);
    expect(parsed.flagLimit).toBe(15);
  });

  it('allows flagLimit up to 200', () => {
    const parsed = z.object(gscLocalVisibilityInputSchema).parse({ flagLimit: 200 });
    expect(parsed.flagLimit).toBe(200);
  });
});
