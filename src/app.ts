import express, { type Router } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import { env } from './config/env.js';
import { AppError, errorHandler } from './middleware/error.middleware.js';
import { logger } from './shared/logger.js';
import { instituteAuthRouter } from './modules/auth/institute/index.js';
import { platformAuthRouter, platformRbacRouter } from './modules/auth/platform/index.js';
import { institutesRouter } from './modules/institutes/index.js';
import { academicFilesRouter, createPublicStudentAchievementsRouter, createStudentAchievementHistoryRouter, studentAcademicFilesRouter } from './modules/academic/index.js';
import {
  platformFeaturesRouter,
  platformPlansRouter,
  publicPlansRouter,
} from './modules/platform/plans/index.js';
import {
  ownerSubscriptionsRouter,
  platformOwnersRouter,
  platformSubscriptionsRouter,
} from './modules/platform/subscriptions/index.js';
import { publicEnquiriesRouter } from './modules/students/index.js';
import { createStudentPracticeRouter, createStudentNotificationsRouter, createStudentRankingsRouter } from './modules/academic/index.js';
import { createStudentAuthRouter } from './modules/auth/student/student-auth.routes.js';
import { studentPortalRouter } from './modules/auth/student/student-portal.routes.js';
import { publicWebsiteResolutionRouter } from './modules/websites/website-domains.routes.js';
import { publicWebsiteContentRouter } from './modules/websites/public-website.routes.js';
import { websitePreviewSessionsRouter } from './modules/websites/website-preview-sessions.routes.js';
import { platformProvidersRouter } from './modules/communication/providers/platform-providers.routes.js';
import { platformSendersRouter } from './modules/communication/senders/platform-senders.routes.js';
import { platformTemplatesRouter } from './modules/communication/templates/platform-templates.routes.js';
import { providerWebhooksRouter } from './modules/communication/webhooks/provider-webhooks.routes.js';
import { platformCommunicationPricingRouter } from './modules/communication/pricing/pricing.routes.js';
import { platformCommunicationAccountingRouter } from './modules/communication/accounting/accounting.routes.js';
import { platformCommunicationAdminRouter } from './modules/communication/platform-admin.routes.js';
import { studentAnnouncementsRouter } from './modules/communication/announcements/student-announcements.routes.js';

export interface CreateAppOptions {
  instituteAuthRouter?: Router;
  institutesRouter?: Router;
  ownerSubscriptionsRouter?: Router;
  platformAuthRouter?: Router;
  platformRbacRouter?: Router;
  platformPlansRouter?: Router;
  platformFeaturesRouter?: Router;
  platformSubscriptionsRouter?: Router;
  platformOwnersRouter?: Router;
  publicPlansRouter?: Router;
  publicEnquiriesRouter?: Router;
  studentPracticeRouter?: Router;
  studentNotificationsRouter?: Router;
  studentRankingsRouter?: Router;
  studentAuthRouter?: Router;
  studentPortalRouter?: Router;
  providerWebhooksRouter?: Router;
}

export function createApp(options: CreateAppOptions = {}) {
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
    const startedAt = performance.now();
    res.once('finish', () => {
      logger.info(
        {
          requestId,
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
        },
        'Request completed',
      );
    });
    next();
  });
  // Provider routes mount before JSON parsing so signature checks receive exact request bytes.
  app.use('/v1/webhooks', options.providerWebhooksRouter ?? providerWebhooksRouter);
  app.use(express.json({ limit: '128kb' }));

  app.get('/health', (_req, res) => res.json({ data: { status: 'ok' } }));
  app.use('/v1/auth/institute', options.instituteAuthRouter ?? instituteAuthRouter);
  app.use('/v1/auth/student', options.studentAuthRouter ?? createStudentAuthRouter());
  app.use('/v1/student', options.studentPortalRouter ?? studentPortalRouter);
  app.use('/v1/student', studentAnnouncementsRouter);
  app.use('/v1/student', studentAcademicFilesRouter);
  app.use('/v1/auth/platform', options.platformAuthRouter ?? platformAuthRouter);
  app.use('/v1/platform/rbac', options.platformRbacRouter ?? platformRbacRouter);
  app.use('/v1/platform/plans', options.platformPlansRouter ?? platformPlansRouter);
  app.use('/v1/platform/features', options.platformFeaturesRouter ?? platformFeaturesRouter);
  app.use(
    '/v1/platform/subscriptions',
    options.platformSubscriptionsRouter ?? platformSubscriptionsRouter,
  );
  app.use('/v1/platform/owners', options.platformOwnersRouter ?? platformOwnersRouter);
  app.use('/v1/platform/communication/providers', platformProvidersRouter);
  app.use('/v1/platform/communication/prices', platformCommunicationPricingRouter);
  app.use('/v1/platform/communication/accounting', platformCommunicationAccountingRouter);
  app.use('/v1/platform/communication/sender-identities', platformSendersRouter);
  app.use('/v1/platform/communication/templates', platformTemplatesRouter);
  app.use('/v1/platform/communication', platformCommunicationAdminRouter);
  app.use('/v1/plans', options.publicPlansRouter ?? publicPlansRouter);
  app.use('/v1/public/websites', origins.length ? cors({ origin: origins, credentials: false }) : (_req, _res, next) => next(), publicWebsiteResolutionRouter);
  app.use('/v1/public/websites', origins.length ? cors({ origin: origins, credentials: false }) : (_req, _res, next) => next(), publicWebsiteContentRouter);
  app.use('/v1/public/website-previews', websitePreviewSessionsRouter);
  app.use(
    '/v1/public/institutes',
    origins.length ? cors({ origin: origins, credentials: false }) : (_req, _res, next) => next(),
    options.publicEnquiriesRouter ?? publicEnquiriesRouter,
  );
  app.use('/v1/public/institutes', createPublicStudentAchievementsRouter());
  app.use('/v1/subscriptions', options.ownerSubscriptionsRouter ?? ownerSubscriptionsRouter);
  app.use('/v1/student', options.studentPracticeRouter ?? createStudentPracticeRouter());
  app.use('/v1/student/notifications', options.studentNotificationsRouter ?? createStudentNotificationsRouter());
  app.use('/v1/student', createStudentAchievementHistoryRouter());
  app.use('/v1/student', options.studentRankingsRouter ?? createStudentRankingsRouter());
  app.use('/v1/institutes', options.institutesRouter ?? institutesRouter);
  app.use('/v1/institutes', academicFilesRouter);

  app.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found')));
  app.use(errorHandler);
  return app;
}
