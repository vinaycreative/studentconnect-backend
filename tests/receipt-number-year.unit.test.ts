import { describe, expect, it } from 'vitest';
import { receiptNumberPatternForIssuedAt } from './helpers/receipt-number.js';

describe('receipt number issue-year contract', () => {
  it('matches the UTC issue year across a December-to-January boundary', () => {
    expect('RCP-2026-000001').toMatch(receiptNumberPatternForIssuedAt('2026-12-31T23:59:59.999Z'));
    expect('RCP-2027-000001').toMatch(receiptNumberPatternForIssuedAt('2027-01-01T00:00:00.000Z'));
    expect('RCP-2026-000001').not.toMatch(receiptNumberPatternForIssuedAt('2027-01-01T00:00:00.000Z'));
  });
});
