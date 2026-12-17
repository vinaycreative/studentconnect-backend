import { describe, expect, it } from 'vitest';
import {
  issueStudentIdCardsSchema,
  replaceStudentIdCardSchema,
  resolveStudentIdCardSchema,
  revokeStudentIdCardSchema,
} from '../src/modules/students/id-cards/id-cards.schema.js';

const studentId = '5cd8ce0b-99b5-4f75-868f-a3b1a167c8c6';

describe('student ID card request validation', () => {
  it('accepts a single generated or externally identified card', () => {
    expect(issueStudentIdCardsSchema.parse({ cards: [{ student_id: studentId }] }).cards).toHaveLength(1);
    expect(issueStudentIdCardsSchema.parse({ cards: [{ student_id: studentId, external_identifier: 'INST-00019' }] }).cards[0]?.external_identifier)
      .toBe('INST-00019');
  });

  it('supports bounded bulk issuance and rejects duplicate students or more than 100 cards', () => {
    const cards = Array.from({ length: 100 }, (_, index) => ({
      student_id: `00000000-0000-4000-8000-${index.toString().padStart(12, '0')}`,
    }));
    expect(issueStudentIdCardsSchema.parse({ cards }).cards).toHaveLength(100);
    expect(() => issueStudentIdCardsSchema.parse({ cards: [...cards, { student_id: studentId }] })).toThrow();
    expect(() => issueStudentIdCardsSchema.parse({ cards: [{ student_id: studentId }, { student_id: studentId }] })).toThrow();
  });

  it('requires exact scan tokens, replacement identifiers when supplied, and non-empty revocation reasons', () => {
    expect(resolveStudentIdCardSchema.parse({ card_token: 'SC-opaque-token' }).card_token).toBe('SC-opaque-token');
    expect(() => resolveStudentIdCardSchema.parse({ card_token: '   ' })).toThrow();
    expect(replaceStudentIdCardSchema.parse({ external_identifier: 'SCHOOL-019' }).external_identifier).toBe('SCHOOL-019');
    expect(revokeStudentIdCardSchema.parse({ reason: 'Lost card' }).reason).toBe('Lost card');
    expect(() => revokeStudentIdCardSchema.parse({ reason: '  ' })).toThrow();
  });
});
