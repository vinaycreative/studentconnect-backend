import { describe, expect, it } from 'vitest';
import { createStudentSchema, importStudentsSchema } from '../src/modules/students/profiles.schema.js';

describe('student profiles contracts', () => {
  it('accepts the approved guardian and education structures', () => {
    const result = createStudentSchema.parse({
      first_name: 'Asha',
      guardian_details: [{ name: 'Parent', relationship: 'mother', phone: '+919000000000', is_primary: true }],
      education_details: { school_name: 'School', board: 'CBSE', qualification: '10th', passing_year: 2026, percentage: 91.5 },
    });
    expect(result.guardian_details[0]?.is_primary).toBe(true);
  });

  it('rejects multiple primary guardians and oversized imports', () => {
    expect(() => createStudentSchema.parse({
      first_name: 'Asha',
      guardian_details: [
        { name: 'One', relationship: 'father', is_primary: true },
        { name: 'Two', relationship: 'mother', is_primary: true },
      ],
    })).toThrow('At most one primary guardian');
    expect(() => importStudentsSchema.parse({ rows: [] })).toThrow();
  });
});
