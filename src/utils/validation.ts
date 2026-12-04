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

export const isValidHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

export const isValidIsoCalendarDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split('-').map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (!year || !month || !day) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
};

export const isValidPastOrTodayDate = (value: string): boolean => {
  if (!isValidIsoCalendarDate(value)) return false;
  const todayUtc = new Date().toISOString().slice(0, 10);
  return value <= todayUtc;
};

export const sanitizeSearch = (raw: string): string =>
  raw
    .replace(/[%_\\]/g, (ch) => `\\${ch}`)
    .replace(/[(),."]/g, ' ')
    .trim();

export const priceSchema = z
  .union([z.number(), z.string().trim()])
  .transform((val) => (typeof val === 'number' ? val : Number(val)))
  .refine((num) => Number.isFinite(num) && num >= 0 && Math.round(num * 100) === num * 100, {
    message: 'Price must be a nonnegative amount with at most 2 decimal places',
  });
