import { z } from 'zod';

export const provisionInstituteSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Institute name must be at least 2 characters')
    .max(255, 'Institute name cannot exceed 255 characters'),
  cityId: z.string().uuid('Valid city ID is required'),
  adminFullName: z
    .string()
    .trim()
    .min(2, 'Admin name must be at least 2 characters')
    .max(255, 'Admin name cannot exceed 255 characters'),
  adminEmail: z
    .string()
    .trim()
    .email('Invalid email address')
    .max(255, 'Email cannot exceed 255 characters'),
  initials: z
    .string()
    .trim()
    .min(2, 'Initials must be 2 uppercase letters')
    .max(4, 'Initials cannot exceed 4 characters')
    .regex(/^[A-Za-z]+$/, 'Initials must contain only alphabetic characters')
    .optional(),
  phone: z.string().trim().optional(),
  email: z.string().trim().email('Invalid institute email').optional(),
  address: z.record(z.string(), z.unknown()).default({}),
});

export type ProvisionInstituteInput = z.infer<typeof provisionInstituteSchema>;

export const updateInstituteSchema = z.object({
  name: z.string().trim().min(2).max(255).optional(),
  phone: z.string().trim().optional(),
  email: z.string().trim().email().optional(),
  address: z.record(z.string(), z.unknown()).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});

export type UpdateInstituteInput = z.infer<typeof updateInstituteSchema>;

export const createCitySchema = z.object({
  name: z.string().trim().min(2, 'City name must be at least 2 characters').max(100),
  code: z
    .string()
    .trim()
    .length(3, 'City code must be exactly 3 uppercase letters')
    .regex(/^[A-Za-z]{3}$/, 'City code must be 3 alphabetic letters')
    .transform((val) => val.toUpperCase()),
  stateCode: z
    .string()
    .trim()
    .length(2, 'State code must be 2 characters (e.g. MH, DL)')
    .transform((val) => val.toUpperCase()),
  countryCode: z
    .string()
    .trim()
    .length(3, 'Country code must be 3 characters')
    .default('IND')
    .transform((val) => val.toUpperCase()),
});

export type CreateCityInput = z.infer<typeof createCitySchema>;
