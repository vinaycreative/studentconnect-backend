import type { RequestHandler } from 'express';
import { AppError } from './errors.js';
import { authClient, userClient } from './supabase.js';

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.header('authorization');
  const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  if (!token) return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));

  // Do not use getSession() or decode JWT locally as proof of authentication.
  const { data, error } = await authClient().auth.getUser(token);
  if (error || !data.user) return next(new AppError(401, 'UNAUTHENTICATED', 'Invalid authentication'));

  req.auth = { userId: data.user.id, email: data.user.email ?? null, db: userClient(token) };
  next();
};
