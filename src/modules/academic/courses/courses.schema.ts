import { z } from 'zod';

const queryBooleanSchema = z
  .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
  .optional();

const feeSchema = z
  .union([
    z.number(),
    z.string().trim().min(1, 'Fee amount cannot be empty'),
  ])
  .transform((val) => (typeof val === 'number' ? val : Number(val)))
  .refine(
    (num) =>
      Number.isFinite(num) &&
      num >= 0 &&
      Math.abs(Math.round(num * 100) - num * 100) < 1e-6,
    { message: 'Fee must be a nonnegative amount with at most 2 decimal places' },
  );

const optionalNullableDescriptionSchema = z
  .string()
  .transform((v) => v.trim())
  .pipe(z.string().min(1).max(4000))
  .nullable()
  .optional();

const courseBranchItemSchema = z
  .object({
    branch_id: z.uuid('Invalid branch ID'),
    fee_override: feeSchema.nullable().optional(),
  })
  .strict();

const uniqueCourseBranchesSchema = z.array(courseBranchItemSchema).superRefine((items, ctx) => {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (seen.has(item.branch_id)) {
      ctx.addIssue({
        code: 'custom',
        path: [index, 'branch_id'],
        message: 'Duplicate branch_id in branches',
      });
    }
    seen.add(item.branch_id);
  });
});

const courseSubjectItemSchema = z
  .object({
    subject_id: z.uuid('Invalid subject ID'),
    sort_order: z.number().int().min(0, 'sort_order must be nonnegative').default(0),
  })
  .strict();

const uniqueCourseSubjectsSchema = z.array(courseSubjectItemSchema).superRefine((items, ctx) => {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (seen.has(item.subject_id)) {
      ctx.addIssue({
        code: 'custom',
        path: [index, 'subject_id'],
        message: 'Duplicate subject_id in subjects',
      });
    }
    seen.add(item.subject_id);
  });
});

const reorderCourseSubjectItemSchema = z
  .object({
    subject_id: z.uuid('Invalid subject ID'),
    sort_order: z.number().int().min(0, 'sort_order must be nonnegative'),
  })
  .strict();

export const courseInstituteParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const courseParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  courseId: z.uuid('Invalid course ID'),
});

export const courseBranchParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  courseId: z.uuid('Invalid course ID'),
  branchId: z.uuid('Invalid branch ID'),
});

export const courseSubjectParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  courseId: z.uuid('Invalid course ID'),
  subjectId: z.uuid('Invalid subject ID'),
});

export const listCoursesQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  status: z.enum(['active', 'inactive', 'archived']).optional(),
  include_archived: queryBooleanSchema.transform((v) => v ?? false),
  branch_availability_type: z.enum(['all', 'selected']).optional(),
  branch_id: z.uuid('Invalid branch ID').optional(),
  subject_id: z.uuid('Invalid subject ID').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createCourseSchema = z
  .object({
    name: z.string().trim().min(1, 'Course name is required').max(160),
    description: optionalNullableDescriptionSchema,
    duration_value: z.number().int().min(1, 'duration_value must be positive').nullable().optional(),
    duration_unit: z.enum(['days', 'weeks', 'months', 'years']).nullable().optional(),
    base_fee: feeSchema,
    branch_availability_type: z.enum(['all', 'selected']).default('all'),
    branches: uniqueCourseBranchesSchema.optional(),
    subjects: uniqueCourseSubjectsSchema.optional(),
  })
  .strict()
  .refine(
    (data) => {
      const hasVal = data.duration_value !== undefined && data.duration_value !== null;
      const hasUnit = data.duration_unit !== undefined && data.duration_unit !== null;
      return hasVal === hasUnit;
    },
    {
      message: 'duration_value and duration_unit must be provided together',
      path: ['duration_unit'],
    },
  );

export const updateCourseSchema = z
  .object({
    name: z.string().trim().min(1, 'Course name cannot be empty').max(160).optional(),
    description: optionalNullableDescriptionSchema,
    duration_value: z.number().int().min(1, 'duration_value must be positive').nullable().optional(),
    duration_unit: z.enum(['days', 'weeks', 'months', 'years']).nullable().optional(),
    base_fee: feeSchema.optional(),
    branch_availability_type: z.enum(['all', 'selected']).optional(),
    branches: uniqueCourseBranchesSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one course field must be provided for update',
  })
  .refine(
    (data) => {
      const touchesVal = data.duration_value !== undefined;
      const touchesUnit = data.duration_unit !== undefined;
      if (!touchesVal && !touchesUnit) return true;
      if (touchesVal !== touchesUnit) return false;
      const hasVal = data.duration_value !== null;
      const hasUnit = data.duration_unit !== null;
      return hasVal === hasUnit;
    },
    {
      message: 'duration_value and duration_unit must be provided or cleared together',
      path: ['duration_unit'],
    },
  );

export const setCourseBranchesSchema = z
  .object({
    branch_availability_type: z.enum(['all', 'selected']),
    branches: uniqueCourseBranchesSchema.default([]),
  })
  .strict();

export const setCourseBranchPricingSchema = z
  .object({
    fee_override: feeSchema.nullable(),
  })
  .strict();

export const assignCourseSubjectSchema = z
  .object({
    subject_id: z.uuid('Invalid subject ID'),
    sort_order: z.number().int().min(0, 'sort_order must be nonnegative').default(0),
  })
  .strict();

export const reorderCourseSubjectsSchema = z
  .object({
    subjects: z
      .array(reorderCourseSubjectItemSchema)
      .min(1, 'At least one subject ordering entry is required')
      .superRefine((items, ctx) => {
        const seen = new Set<string>();
        items.forEach((item, index) => {
          if (seen.has(item.subject_id)) {
            ctx.addIssue({
              code: 'custom',
              path: [index, 'subject_id'],
              message: 'Duplicate subject_id in reorder request',
            });
          }
          seen.add(item.subject_id);
        });
      }),
  })
  .strict();

export type ListCoursesQuery = z.infer<typeof listCoursesQuerySchema>;
export type CreateCourseInput = z.infer<typeof createCourseSchema>;
export type UpdateCourseInput = z.infer<typeof updateCourseSchema>;
export type SetCourseBranchesInput = z.infer<typeof setCourseBranchesSchema>;
export type SetCourseBranchPricingInput = z.infer<typeof setCourseBranchPricingSchema>;
export type AssignCourseSubjectInput = z.infer<typeof assignCourseSubjectSchema>;
export type ReorderCourseSubjectsInput = z.infer<typeof reorderCourseSubjectsSchema>;
