import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import { env } from './config/env.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { platformRouter } from './modules/platform/platform.routes.js';
import { staffRouter } from './modules/staff/staff.routes.js';
import { identityRouter } from './modules/identity/identity.routes.js';
import { institutesRouter } from './modules/institutes/institutes.routes.js';
import { studentsRouter } from './modules/students/students.routes.js';
import { feesRouter } from './modules/fees/fees.routes.js';
import { attendanceRouter } from './modules/attendance/attendance.routes.js';
import { createAcademicsRouter } from './modules/academics/academics.routes.js';
import { AppError, errorHandler } from './middleware/error.middleware.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  const origins = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  if (origins.length) app.use(cors({ origin: origins, credentials: true }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    const incoming = req.header('x-request-id');
    const requestId = incoming && /^[a-zA-Z0-9_-]{1,80}$/.test(incoming) ? incoming : randomUUID();
    req.headers['x-request-id'] = requestId;
    res.setHeader('X-Request-ID', requestId);
    next();
  });
  app.use(express.json({ limit: '128kb' }));
  app.get('/health', (_req, res) => res.json({ data: { status: 'ok' } }));

  const academicsRouter = createAcademicsRouter();

  // Mount API endpoints under /v1 and /api/v1
  app.use('/v1', authRouter);
  app.use('/v1', platformRouter);
  app.use('/v1', staffRouter);
  app.use('/v1', identityRouter);
  app.use('/v1', institutesRouter);
  app.use('/v1', studentsRouter);
  app.use('/v1', feesRouter);
  app.use('/v1', attendanceRouter);
  app.use('/v1', academicsRouter);

  // Also mount under /api/v1 for Next.js CRM proxy compatibility
  app.use('/api/v1', authRouter);
  app.use('/api/v1', platformRouter);
  app.use('/api/v1', staffRouter);
  app.use('/api/v1', academicsRouter);

  app.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found')));
  app.use(errorHandler);
  return app;
}
