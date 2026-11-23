import { describe, expect, it } from 'vitest';
import {
  formatEmployeeLoginId,
  formatInstituteCode,
  formatSequence,
  isEmailIdentifier,
  isEmployeeLoginId,
  suggestInstituteInitials,
} from '../src/modules/identity/identity-generators.js';

describe('Identity Generation & Normalization', () => {
  describe('suggestInstituteInitials', () => {
    it('generates two-letter initials from first two significant words', () => {
      expect(suggestInstituteInitials('Allen Career Institute')).toBe('AC');
      expect(suggestInstituteInitials('Bright Future Academy')).toBe('BF');
      expect(suggestInstituteInitials('Success Coaching')).toBe('SC');
    });

    it('generates two-letter initials for single significant word', () => {
      expect(suggestInstituteInitials('Target Academy')).toBe('TA');
      expect(suggestInstituteInitials('Apex')).toBe('AP');
    });

    it('handles institute names with common legal and stop words', () => {
      expect(suggestInstituteInitials('The Allen Career Institute Pvt Ltd')).toBe('AC');
      expect(suggestInstituteInitials('Institute of Mathematics')).toBe('MA');
    });

    it('falls back safely for short or special character inputs', () => {
      expect(suggestInstituteInitials('A')).toBe('AX');
      expect(suggestInstituteInitials('')).toBe('XX');
      expect(suggestInstituteInitials('123 456')).toBe('14');
    });
  });

  describe('formatSequence', () => {
    it('pads sequences with leading zeros to at least 3 digits', () => {
      expect(formatSequence(1)).toBe('001');
      expect(formatSequence(2)).toBe('002');
      expect(formatSequence(99)).toBe('099');
      expect(formatSequence(999)).toBe('999');
    });

    it('expands beyond 999 without truncation', () => {
      expect(formatSequence(1000)).toBe('1000');
      expect(formatSequence(1001)).toBe('1001');
      expect(formatSequence(9999)).toBe('9999');
    });
  });

  describe('formatInstituteCode', () => {
    it('generates format: [2-letter initials][3-letter city][sequence]', () => {
      // First Pune institute receives sequence 001
      expect(formatInstituteCode('AC', 'PUN', 1)).toBe('ACPUN001');

      // Second Pune institute receives sequence 002 regardless of initials
      expect(formatInstituteCode('BF', 'PUN', 2)).toBe('BFPUN002');
      expect(formatInstituteCode('SC', 'PUN', 3)).toBe('SCPUN003');

      // First Mumbai institute independently receives sequence 001
      expect(formatInstituteCode('AC', 'MUM', 1)).toBe('ACMUM001');

      // First Nashik institute
      expect(formatInstituteCode('TA', 'NAS', 1)).toBe('TANAS001');
    });

    it('handles sequences beyond 999 properly', () => {
      expect(formatInstituteCode('AC', 'PUN', 1000)).toBe('ACPUN1000');
      expect(formatInstituteCode('AC', 'PUN', 1001)).toBe('ACPUN1001');
    });

    it('normalizes casing and trims inputs', () => {
      expect(formatInstituteCode('ac ', ' pun ', 5)).toBe('ACPUN005');
    });
  });

  describe('formatEmployeeLoginId', () => {
    it('generates format: [Institute Code]E[Employee Sequence]', () => {
      // Initial admin receives E001
      expect(formatEmployeeLoginId('ACPUN001', 1)).toBe('ACPUN001E001');

      // Subsequent employees receive next sequence independently per institute
      expect(formatEmployeeLoginId('ACPUN001', 2)).toBe('ACPUN001E002');
      expect(formatEmployeeLoginId('ACPUN001', 3)).toBe('ACPUN001E003');

      // Other institute has independent employee sequence
      expect(formatEmployeeLoginId('ACMUM001', 1)).toBe('ACMUM001E001');
      expect(formatEmployeeLoginId('BFPUN002', 1)).toBe('BFPUN002E001');
    });

    it('expands employee sequence beyond 999 without truncation', () => {
      expect(formatEmployeeLoginId('ACPUN001', 1000)).toBe('ACPUN001E1000');
    });
  });

  describe('Identifier Detection', () => {
    it('identifies employee login IDs case-insensitively', () => {
      expect(isEmployeeLoginId('ACPUN001E001')).toBe(true);
      expect(isEmployeeLoginId('acpun001e001')).toBe(true);
      expect(isEmployeeLoginId('TAPUN1000E005')).toBe(true);
      expect(isEmployeeLoginId('ACPUN001E1000')).toBe(true);

      expect(isEmployeeLoginId('user@example.com')).toBe(false);
      expect(isEmployeeLoginId('INVALID_ID')).toBe(false);
      expect(isEmployeeLoginId('ACPUN001')).toBe(false);
    });

    it('identifies email addresses', () => {
      expect(isEmailIdentifier('rahul@allen.edu')).toBe(true);
      expect(isEmailIdentifier('admin+test@domain.com')).toBe(true);
      expect(isEmailIdentifier('ACPUN001E001')).toBe(false);
      expect(isEmailIdentifier('not-an-email')).toBe(false);
    });
  });

  describe('Concurrency & Non-recycling Simulation', () => {
    it('simulates atomic city sequence generation without collisions', async () => {
      let citySeq = 0;
      const allocateCitySequence = async (initials: string, city: string) => {
        citySeq += 1;
        return formatInstituteCode(initials, city, citySeq);
      };

      // Simulate 50 concurrent institute creations in Pune
      const promises = Array.from({ length: 50 }, (_, i) =>
        allocateCitySequence(i % 2 === 0 ? 'AC' : 'BF', 'PUN'),
      );

      const results = await Promise.all(promises);
      const uniqueCodes = new Set(results);

      expect(results.length).toBe(50);
      expect(uniqueCodes.size).toBe(50);
      expect(results).toContain('ACPUN001');
      expect(results).toContain('BFPUN050');
    });

    it('simulates atomic employee sequence generation without collisions', async () => {
      let empSeq = 0;
      const allocateEmpSequence = async (instCode: string) => {
        empSeq += 1;
        return formatEmployeeLoginId(instCode, empSeq);
      };

      // Simulate 30 concurrent employee creations in an institute
      const promises = Array.from({ length: 30 }, () => allocateEmpSequence('ACPUN001'));
      const results = await Promise.all(promises);
      const uniqueEmpIds = new Set(results);

      expect(results.length).toBe(30);
      expect(uniqueEmpIds.size).toBe(30);
      expect(results).toContain('ACPUN001E001');
      expect(results).toContain('ACPUN001E030');
    });
  });
});
