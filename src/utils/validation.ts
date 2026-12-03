import { z } from 'zod';

const E164_PHONE = /^\+[1-9]\d{6,14}$/;

export const normalizeEmail = (value: string): string => value.trim().toLowerCase();

export const normalizePhone = (value: string): string => value.trim().replace(/[\s()-]+/g, '');

export const emailSchema = z
  .string()
  .transform(normalizeEmail)
  .pipe(z.email('Invalid email address').max(320));

export const phoneSchema = z
  .string()
  .transform(normalizePhone)
  .pipe(z.string().regex(E164_PHONE, 'Phone must be in E.164 format (e.g. +919876543210)'));

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine((v) => !v.includes('\u0000'), 'Invalid password characters')
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Password must include a letter and a number');
