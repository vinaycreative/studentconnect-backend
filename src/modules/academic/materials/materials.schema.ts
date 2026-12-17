import { z } from 'zod';

const externalUrl = z.string().trim().url().max(2048).refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !['localhost', '127.0.0.1', '::1'].includes(url.hostname.toLowerCase());
  } catch { return false; }
}, 'Only public HTTPS URLs without credentials are allowed');
const title = z.string().trim().min(1).max(200);
const description = z.string().trim().max(4000).nullable().optional();
const resourceType = z.enum(['document', 'image', 'external_link', 'video_link']);
const source = {
  file_id: z.uuid().nullable().optional(),
  external_url: externalUrl.nullable().optional(),
};

export const materialParamsSchema = z.object({ instituteId: z.uuid(), materialId: z.uuid() });
export const studentMaterialsParamsSchema = z.object({ instituteId: z.uuid(), studentId: z.uuid() });
export const listMaterialsSchema = z.object({
  status: z.enum(['draft', 'published', 'archived']).optional(),
  resource_type: resourceType.optional(),
  subject_id: z.uuid().optional(),
  course_id: z.uuid().optional(),
  batch_id: z.uuid().optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createMaterialSchema = z.object({
  title,
  description,
  resource_type: resourceType,
  subject_id: z.uuid().nullable().optional(),
  ...source,
}).strict().superRefine((value, ctx) => {
  const hasFile = Boolean(value.file_id);
  const hasUrl = Boolean(value.external_url);
  if (hasFile === hasUrl) ctx.addIssue({ code: 'custom', message: 'Provide exactly one of file_id or external_url' });
  if ((value.resource_type === 'document' || value.resource_type === 'image') !== hasFile) {
    ctx.addIssue({ code: 'custom', message: 'Resource type must match its file or URL source' });
  }
});

export const updateMaterialSchema = z.object({
  title: title.optional(),
  description,
  resource_type: resourceType.optional(),
  subject_id: z.uuid().nullable().optional(),
  ...source,
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one field is required');

export const setMaterialTargetsSchema = z.object({
  targets: z.array(z.union([
    z.object({ course_id: z.uuid() }).strict(),
    z.object({ batch_id: z.uuid() }).strict(),
  ])).max(100),
}).strict();

export type ListMaterialsQuery = z.infer<typeof listMaterialsSchema>;
export type CreateMaterialInput = z.infer<typeof createMaterialSchema>;
export type UpdateMaterialInput = z.infer<typeof updateMaterialSchema>;
export type MaterialTargetInput = z.infer<typeof setMaterialTargetsSchema>['targets'][number];
