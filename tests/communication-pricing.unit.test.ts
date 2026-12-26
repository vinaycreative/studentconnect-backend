import { describe, expect, it } from 'vitest';
import { calculateGrossEstimateMicroPaise, createPriceSchema } from '../src/modules/communication/pricing/prices.service.js';

const managedEmailPrice = {
  channel: 'email',
  provider: 'resend',
  provider_ownership_model: 'managed',
  destination_scope: 'GLOBAL',
  category: 'standard',
  billable_unit: 'email_recipient',
  currency: 'INR',
  provider_cost_micro_units: '125000',
  provider_cost_currency: 'USD',
  selling_price_micro_paise: '2500000',
  effective_from: '2026-12-01T00:00:00Z',
};

describe('COM-BE-16 communication pricing contracts', () => {
  it('multiplies exact micro-paise values with BigInt and returns a decimal string', () => {
    expect(calculateGrossEstimateMicroPaise('2500000', 3)).toBe('7500000');
    expect(calculateGrossEstimateMicroPaise('9007199254740991', 500)).toBe('4503599627370495500');
    expect(calculateGrossEstimateMicroPaise('0', 0)).toBe('0');
  });

  it('rejects unsafe, fractional, negative, or malformed price and unit inputs', () => {
    expect(() => calculateGrossEstimateMicroPaise('1.25', 1)).toThrow();
    expect(() => calculateGrossEstimateMicroPaise('-1', 1)).toThrow();
    expect(() => calculateGrossEstimateMicroPaise('9007199254740992', 1)).toThrow();
    expect(() => calculateGrossEstimateMicroPaise('1', Number.MAX_SAFE_INTEGER + 1)).toThrow();
    expect(() => calculateGrossEstimateMicroPaise('1', -1)).toThrow();
  });

  it('accepts a managed price with exact INR selling amount and separate provider cost currency', () => {
    expect(createPriceSchema.parse(managedEmailPrice)).toMatchObject({
      provider_cost_micro_units: '125000', provider_cost_currency: 'USD', selling_price_micro_paise: '2500000',
    });
  });

  it('rejects channel-unit mismatches and incomplete provider cost pairs', () => {
    expect(() => createPriceSchema.parse({ ...managedEmailPrice, billable_unit: 'sms_segment' })).toThrow();
    expect(() => createPriceSchema.parse({ ...managedEmailPrice, provider_cost_currency: null })).toThrow();
  });

  it('does not collect a StudentConnect selling price or provider cost for institute-owned accounts', () => {
    const instituteEmailPrice = {
      ...managedEmailPrice,
      provider_ownership_model: 'institute',
      provider_cost_micro_units: null,
      provider_cost_currency: null,
      selling_price_micro_paise: null,
    };
    expect(createPriceSchema.parse(instituteEmailPrice).provider_ownership_model).toBe('institute');
    expect(() => createPriceSchema.parse({ ...instituteEmailPrice, selling_price_micro_paise: '1' })).toThrow();
    expect(() => createPriceSchema.parse({ ...instituteEmailPrice, provider_cost_micro_units: '1', provider_cost_currency: 'INR' })).toThrow();
  });

  it('rejects selling prices outside the exact supported integer range', () => {
    expect(() => createPriceSchema.parse({ ...managedEmailPrice, selling_price_micro_paise: '9007199254740992' })).toThrow();
  });
});
