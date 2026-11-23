/**
 * Password Security & Cryptography Module
 *
 * Implements Argon2id with configurable parameters, strict password policy,
 * common-passwords blacklist checking, and cryptographically secure random token generation.
 */

import argon2 from 'argon2';
import crypto from 'node:crypto';

// Common weak / compromised passwords blacklist
const COMMON_PASSWORDS_BLACKLIST = new Set([
  'password',
  'password123',
  'password123456',
  'password123456789',
  '123456789012345',
  'qwertyuiopasdfg',
  'administrator12',
  'admin1234567890',
  'studentconnect1',
  'changeme1234567',
  'welcome12345678',
  'letmein12345678',
  'defaultpassword',
  'iloveyou1234567',
]);

export interface PasswordValidationResult {
  valid: boolean;
  message?: string;
}

/**
 * Validates a user-supplied password according to StudentConnect policy:
 * - Minimum 15 characters
 * - Support at least 64 (up to 128) characters
 * - Permits spaces, passphrases, and password managers
 * - Rejects commonly used and known-compromised passwords
 * - Does not enforce arbitrary character-composition rules (e.g. 1 uppercase + 1 symbol)
 */
export function validatePasswordPolicy(password: string): PasswordValidationResult {
  if (!password || typeof password !== 'string') {
    return { valid: false, message: 'Password is required' };
  }

  if (password.length < 15) {
    return { valid: false, message: 'Password must be at least 15 characters long' };
  }

  if (password.length > 128) {
    return { valid: false, message: 'Password must not exceed 128 characters' };
  }

  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS_BLACKLIST.has(lower)) {
    return { valid: false, message: 'This password is too common and easily guessed. Please choose a more secure passphrase.' };
  }

  // Check simple repeated characters like 'aaaaaaaaaaaaaaa'
  if (/^(.)\1+$/.test(password)) {
    return { valid: false, message: 'Password cannot consist of a single repeated character' };
  }

  return { valid: true };
}

/**
 * Hashes a password using Argon2id.
 */
export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536, // 64 MB
    timeCost: 3,
    parallelism: 4,
  });
}

/**
 * Verifies a plaintext password against an Argon2id hash.
 * Constant-time / timing-attack safe.
 */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

/**
 * Generates a cryptographically secure random opaque token (e.g. for sessions, invitations).
 * Default length 32 bytes -> 64 hex characters (256 bits of entropy).
 */
export function generateSecureToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('hex');
}

/**
 * Computes a SHA-256 hash of an opaque token for secure database storage.
 */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token.trim()).digest('hex');
}
