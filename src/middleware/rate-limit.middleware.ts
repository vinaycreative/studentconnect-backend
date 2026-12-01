import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { AppError } from './error.middleware.js';

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  enabled?: boolean;
  keyGenerator?: (req: Request) => string;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, Bucket>();
  const enabled = options.enabled ?? env.NODE_ENV !== 'test';
  const keyGenerator =
    options.keyGenerator ?? ((req: Request) => `${req.ip ?? 'unknown'}:${req.baseUrl}${req.path}`);

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
    if (!enabled) {
      next();
      return;
    }

    const now = Date.now();
    if (buckets.size > 10_000) {
      for (const [k, b] of buckets) {
        if (b.resetAt <= now) buckets.delete(k);
      }
    }

    const key = keyGenerator(req);
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > options.max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      next(new AppError(429, 'RATE_LIMIT_EXCEEDED', 'Too many requests, please try again later'));
      return;
    }

    next();
  };
}
