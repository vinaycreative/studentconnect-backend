import { describe, expect, it } from 'vitest';
import { websiteSlugSchema } from '../src/modules/websites/websites.routes.js';

describe('WEB-BE-01 website slug validation', () => {
  it('normalizes and accepts valid slugs', () => {
    expect(websiteSlugSchema.parse(' Northside-Academy ')).toBe('northside-academy');
  });
  it.each(['ab', '-academy', 'academy-', 'a.b', 'admin', 'www', 'https://example.com'])('rejects invalid or reserved slug %s', (slug) => {
    expect(websiteSlugSchema.safeParse(slug).success).toBe(false);
  });
});
