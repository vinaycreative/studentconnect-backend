import { isIP } from 'node:net';
import type { CookieOptions, Request, Response } from 'express';
import { env } from '../config/env.js';

export interface RequestClientMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

export const cleanIp = (raw: string | undefined): string | null => {
  if (!raw) return null;
  const ip = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return isIP(ip) !== 0 ? ip : null;
};

export const getClientMeta = (req: Request): RequestClientMeta => {
  const ua = req.get('user-agent')?.trim();
  return {
    ipAddress: cleanIp(req.ip),
    userAgent: ua ? ua.slice(0, 512) : null,
  };
};

export const buildRefreshCookieOptions = (
  cookiePath: string,
  maxAgeSeconds: number,
): CookieOptions => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: cookiePath,
  maxAge: maxAgeSeconds * 1000,
});

export const setRefreshCookieValue = (
  res: Response,
  cookieName: string,
  token: string,
  cookiePath: string,
  maxAgeSeconds: number,
): void => {
  res.cookie(cookieName, token, buildRefreshCookieOptions(cookiePath, maxAgeSeconds));
};

export const clearRefreshCookieValue = (
  res: Response,
  cookieName: string,
  cookiePath: string,
): void => {
  const { maxAge: _maxAge, ...base } = buildRefreshCookieOptions(cookiePath, 0);
  res.clearCookie(cookieName, base);
};
