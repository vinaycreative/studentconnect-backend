import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { AppError } from './error.middleware.js';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  enabled?: boolean;
  getKey?: (req: Request) => string;
}

export const rateLimit = ({
  windowMs,
  max,
  enabled = env.NODE_ENV !== 'test',
  getKey = (req) => `${req.ip ?? 'unknown'}:${req.baseUrl}${req.path}`,
}: RateLimitOptions) => {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!enabled) return next();

    const now = Date.now();
    if (hits.size > 10_000) {
      for (const [k, v] of hits) {
        if (v.resetAt <= now) hits.delete(k);
      }
    }

    const key = getKey(req);
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    entry.count += 1;
    if (entry.count > max) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return next(new AppError(429, 'RATE_LIMIT_EXCEEDED', 'Too many requests, please try again later'));
    }

    next();
  };
};
