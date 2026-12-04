import { z } from 'zod';

const queryBooleanSchema = z
  .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
  .optional();

const optionalNullableDescriptionSchema = z
  .string()
  .transform((v) => v.trim())
  .pipe(z.string().min(1, 'Description cannot be empty').max(4000))
  .nullable()
  .optional();

const positiveCapacitySchema = z
  .number()
  .int('Capacity must be an integer')
  .min(1, 'Capacity must be positive')
  .max(100000, 'Capacity cannot exceed 100000');

export const classroomAmenitiesSchema = z
  .object({
    has_projector: z.boolean().optional(),
    has_smart_board: z.boolean().optional(),
    has_whiteboard: z.boolean().optional(),
    has_ac: z.boolean().optional(),
    has_audio_system: z.boolean().optional(),
    has_wifi: z.boolean().optional(),
    has_recording_setup: z.boolean().optional(),
    is_wheelchair_accessible: z.boolean().optional(),
    seating_type: z
      .enum(['desks', 'chairs', 'benches', 'lab_stations', 'auditorium', 'mixed'])
      .nullable()
      .optional(),
    equipment: z
      .array(z.string().trim().min(1, 'Equipment item cannot be empty').max(60))
      .max(30, 'Equipment list cannot exceed 30 items')
      .superRefine((items, ctx) => {
        const seen = new Set<string>();
        items.forEach((item, index) => {
          const key = item.toLowerCase();
          if (seen.has(key)) {
            ctx.addIssue({
              code: 'custom',
              path: [index],
              message: 'Duplicate equipment item in amenities',
            });
          }
          seen.add(key);
        });
      })
      .optional(),
    notes: z
      .string()
      .transform((v) => v.trim())
      .pipe(z.string().min(1, 'Amenities notes cannot be empty').max(500))
      .nullable()
      .optional(),
  })
  .strict();

export const classroomInstituteParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const classroomParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  classroomId: z.uuid('Invalid classroom ID'),
});

export const listClassroomsQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  branch_id: z.uuid('Invalid branch ID').optional(),
  status: z.enum(['active', 'inactive', 'archived']).optional(),
  include_archived: queryBooleanSchema.transform((v) => v ?? false),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createClassroomSchema = z
  .object({
    branch_id: z.uuid('Invalid branch ID'),
    name: z.string().trim().min(1, 'Classroom name is required').max(160),
    capacity: positiveCapacitySchema.nullable().optional(),
    description: optionalNullableDescriptionSchema,
    amenities: classroomAmenitiesSchema.default({}),
  })
  .strict();

export const updateClassroomSchema = z
  .object({
    name: z.string().trim().min(1, 'Classroom name cannot be empty').max(160).optional(),
    capacity: positiveCapacitySchema.nullable().optional(),
    description: optionalNullableDescriptionSchema,
    amenities: classroomAmenitiesSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one classroom field must be provided for update',
  });

export type ListClassroomsQuery = z.infer<typeof listClassroomsQuerySchema>;
export type CreateClassroomInput = z.infer<typeof createClassroomSchema>;
export type UpdateClassroomInput = z.infer<typeof updateClassroomSchema>;
export type ClassroomAmenitiesInput = z.infer<typeof classroomAmenitiesSchema>;
