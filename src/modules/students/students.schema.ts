import { z } from 'zod';

export const createCourseSchema = z.object({
  name: z.string().trim().min(2, 'Course name must be at least 2 characters').max(100),
  code: z.string().trim().min(1).max(20).optional(),
  branchId: z.string().uuid().optional(),
  description: z.string().trim().max(500).optional(),
});

export const createBatchSchema = z.object({
  name: z.string().trim().min(2, 'Batch name must be at least 2 characters').max(100),
  code: z.string().trim().min(1).max(20).optional(),
  courseId: z.string().uuid('Invalid course ID'),
  academicYearId: z.string().uuid('Invalid academic year ID'),
  branchId: z.string().uuid().optional(),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Format HH:MM or HH:MM:SS').optional(),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Format HH:MM or HH:MM:SS').optional(),
  maxCapacity: z.coerce.number().int().min(1).max(1000).default(50),
});

export const admitStudentSchema = z.object({
  admissionNumber: z.string().trim().min(1, 'Admission number is required').max(50),
  rollNumber: z.string().trim().max(30).optional(),
  firstName: z.string().trim().min(1, 'First name is required').max(50),
  lastName: z.string().trim().min(1, 'Last name is required').max(50),
  branchId: z.string().uuid().optional(),
  email: z.string().trim().email('Invalid email address').optional(),
  phone: z.string().trim().min(7).max(20).optional(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format YYYY-MM-DD').optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
  bloodGroup: z.string().trim().max(10).optional(),
  address: z.record(z.string(), z.unknown()).optional(),
  guardianName: z.string().trim().max(100).optional(),
  guardianRelation: z.string().trim().max(50).optional(),
  guardianPhone: z.string().trim().min(7).max(20).optional(),
  guardianEmail: z.string().trim().email().optional(),
  admissionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format YYYY-MM-DD').optional(),
  initialBatchId: z.string().uuid().optional(),
});

export const updateStudentSchema = z.object({
  firstName: z.string().trim().min(1).max(50).optional(),
  lastName: z.string().trim().min(1).max(50).optional(),
  rollNumber: z.string().trim().max(30).optional(),
  email: z.string().trim().email().optional(),
  phone: z.string().trim().min(7).max(20).optional(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
  bloodGroup: z.string().trim().max(10).optional(),
  address: z.record(z.string(), z.unknown()).optional(),
  guardianName: z.string().trim().max(100).optional(),
  guardianRelation: z.string().trim().max(50).optional(),
  guardianPhone: z.string().trim().min(7).max(20).optional(),
  guardianEmail: z.string().trim().email().optional(),
  status: z.enum(['active', 'inactive', 'graduated', 'suspended', 'dropped']).optional(),
});

export const listStudentsQuerySchema = z.object({
  search: z.string().trim().optional(),
  batchId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  status: z.enum(['active', 'inactive', 'graduated', 'suspended', 'dropped']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const enrollStudentSchema = z.object({
  batchId: z.string().uuid('Invalid batch ID'),
});

export type CreateCourseInput = z.infer<typeof createCourseSchema>;
export type CreateBatchInput = z.infer<typeof createBatchSchema>;
export type AdmitStudentInput = z.infer<typeof admitStudentSchema>;
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;
export type ListStudentsQuery = z.infer<typeof listStudentsQuerySchema>;
export type EnrollStudentInput = z.infer<typeof enrollStudentSchema>;
