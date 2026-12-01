import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { logger } from '../config/logger.js';

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {
  const known = error instanceof AppError;
  const badInput = error instanceof ZodError;
  const status = known ? error.status : badInput ? 400 : 500;
  const code = known ? error.code : badInput ? 'VALIDATION_ERROR' : 'INTERNAL_ERROR';
  const message = known ? error.message : badInput ? 'Invalid request data' : 'Internal server error';

  if (status >= 500) {
    logger.error({ err: error, requestId: req.headers['x-request-id'] }, 'Request failed');
  }

  res.status(status).json({
    error: {
      code,
      message,
    },
  });
};
