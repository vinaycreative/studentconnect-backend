import { describe, expect, it } from 'vitest';
import { mapAcademicPgError } from '../src/modules/academic/academic.helper.js';
import {
  createHolidaySchema, listHolidaysSchema, updateHolidaySchema,
} from '../src/modules/academic/holidays/holidays.schema.js';

const branchId = '2ea975ae-274d-4a8a-84f1-2f9ee5b6f8a1';

describe('BE-02 academic holiday validation', () => {
  it('accepts institute-wide and branch-specific holidays', () => {
    const common = { name: 'Winter break', start_date: '2027-12-20', end_date: '2027-12-31' };
    expect(createHolidaySchema.parse(common).branch_id).toBeUndefined();
    expect(createHolidaySchema.parse({ ...common, branch_id: branchId }).branch_id).toBe(branchId);
    expect(createHolidaySchema.parse({ ...common, branch_id: null }).branch_id).toBeNull();
  });

  it('rejects invalid calendar dates, reversed ranges, unknown fields, and empty updates', () => {
    const common = { name: 'Holiday', start_date: '2027-02-30', end_date: '2027-03-01' };
    expect(() => createHolidaySchema.parse(common)).toThrow();
    expect(() => createHolidaySchema.parse({ ...common, start_date: '2027-04-02', end_date: '2027-04-01' })).toThrow();
    expect(() => createHolidaySchema.parse({ name: 'Holiday', start_date: '2027-04-01', end_date: '2027-04-02', status: 'cancelled' })).toThrow();
    expect(() => updateHolidaySchema.parse({})).toThrow();
    expect(() => updateHolidaySchema.parse({ name: '  ' })).toThrow();
  });

  it('validates overlap filters and paginates list requests', () => {
    expect(listHolidaysSchema.parse({ from_date: '2027-04-01', to_date: '2027-04-30', limit: '20' }).limit).toBe(20);
    expect(() => listHolidaysSchema.parse({ from_date: '2027-05-01', to_date: '2027-04-30' })).toThrow();
  });

  it('maps missing and unauthorized holiday RPC errors', () => {
    expect(() => mapAcademicPgError({ code: 'P0002', message: 'HOLIDAY_NOT_FOUND' })).toThrowError(
      expect.objectContaining({ status: 404, code: 'HOLIDAY_NOT_FOUND' }),
    );
    expect(() => mapAcademicPgError({ code: '42501', message: 'BRANCH_ACCESS_DENIED' })).toThrowError(
      expect.objectContaining({ status: 403, code: 'BRANCH_ACCESS_DENIED' }),
    );
  });
});
