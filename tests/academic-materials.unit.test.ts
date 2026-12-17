import { describe, expect, it } from 'vitest';
import { createMaterialSchema, listMaterialsSchema, setMaterialTargetsSchema, updateMaterialSchema } from '../src/modules/academic/materials/materials.schema.js';

const fileMaterial = {
  title: 'Algebra notes', resource_type: 'document', file_id: '11111111-1111-4111-8111-111111111111',
};

describe('academic materials validation', () => {
  it('accepts a private file reference with a file resource type', () => {
    expect(createMaterialSchema.safeParse(fileMaterial).success).toBe(true);
  });
  it('accepts secure external https resources', () => {
    expect(createMaterialSchema.safeParse({ title: 'Lecture video', resource_type: 'video_link', external_url: 'https://video.example.edu/watch/1' }).success).toBe(true);
  });
  it('rejects mismatched or missing resource sources', () => {
    expect(createMaterialSchema.safeParse({ ...fileMaterial, resource_type: 'image', external_url: 'https://example.edu' }).success).toBe(false);
    expect(createMaterialSchema.safeParse({ title: 'Empty', resource_type: 'document' }).success).toBe(false);
  });
  it('rejects unsafe URL schemes, credentials, and local hosts', () => {
    for (const external_url of ['javascript:alert(1)', 'https://user:pass@example.edu/a', 'https://localhost/a', 'http://example.edu/a']) {
      expect(createMaterialSchema.safeParse({ title: 'Link', resource_type: 'external_link', external_url }).success).toBe(false);
    }
  });
  it('requires at least one valid update field', () => {
    expect(updateMaterialSchema.safeParse({}).success).toBe(false);
    expect(updateMaterialSchema.safeParse({ title: 'Revised title' }).success).toBe(true);
  });
  it('accepts only course or batch targets, with bounded replacement lists', () => {
    expect(setMaterialTargetsSchema.safeParse({ targets: [{ course_id: '11111111-1111-4111-8111-111111111111' }, { batch_id: '22222222-2222-4222-8222-222222222222' }] }).success).toBe(true);
    expect(setMaterialTargetsSchema.safeParse({ targets: [{ course_id: '11111111-1111-4111-8111-111111111111', batch_id: '22222222-2222-4222-8222-222222222222' }] }).success).toBe(false);
    expect(setMaterialTargetsSchema.safeParse({ targets: [{ student_id: '11111111-1111-4111-8111-111111111111' }] }).success).toBe(false);
  });
  it('validates list filters and pagination', () => {
    expect(listMaterialsSchema.parse({ status: 'published', limit: '25' })).toMatchObject({ status: 'published', limit: 25, offset: 0 });
    expect(listMaterialsSchema.safeParse({ limit: '1000' }).success).toBe(false);
  });
});
