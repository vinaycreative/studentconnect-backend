import { describe, expect, it } from 'vitest';
import { ACADEMIC_FILE_MAX_BYTES, ACADEMIC_FILE_SIGNED_URL_SECONDS, validateAcademicFile } from '../src/modules/academic/files/academic-files.service.js';

describe('private academic file validation', () => {
  it('accepts allowed types with matching file signatures', () => {
    expect(() => validateAcademicFile(Buffer.from('%PDF-1.7\ncontent'), 'application/pdf')).not.toThrow();
    expect(() => validateAcademicFile(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png')).not.toThrow();
    expect(() => validateAcademicFile(Buffer.from('name,score\nA,10'), 'text/csv')).not.toThrow();
  });

  it('rejects unsupported types and mismatched content', () => {
    expect(() => validateAcademicFile(Buffer.from('hello'), 'text/html')).toThrowError(/not supported/);
    expect(() => validateAcademicFile(Buffer.from('not a pdf'), 'application/pdf')).toThrowError(/do not match/);
  });

  it('enforces the configured file limit and signed URL lifetime', () => {
    expect(() => validateAcademicFile(Buffer.alloc(0), 'text/plain')).toThrowError(/between 1 byte and 20 MiB/);
    expect(() => validateAcademicFile(Buffer.alloc(ACADEMIC_FILE_MAX_BYTES + 1), 'text/plain')).toThrowError(/between 1 byte and 20 MiB/);
    expect(ACADEMIC_FILE_SIGNED_URL_SECONDS).toBe(60);
  });
});
