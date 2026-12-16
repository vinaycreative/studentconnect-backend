import { type NextFunction, type Request, type RequestHandler, type Response, Router } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import { rateLimit } from '../../../middleware/rate-limit.middleware.js';
import { createPublicEnquiriesController } from './public-enquiries.controller.js';
import { type EnquiriesService, enquiriesService } from './enquiries.service.js';

const MAX_PUBLIC_ENQUIRY_BYTES = 32 * 1024;

export interface PublicEnquiriesRouterOptions {
  service?: EnquiriesService;
  rateLimitEnabled?: boolean;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}

const enforcePayloadLimit: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
  const contentLength = Number(req.header('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_PUBLIC_ENQUIRY_BYTES) {
    return next(new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds allowed size'));
  }
  if (req.body && Buffer.byteLength(JSON.stringify(req.body), 'utf8') > MAX_PUBLIC_ENQUIRY_BYTES) {
    return next(new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds allowed size'));
  }
  next();
};

export const createPublicEnquiriesRouter = (options: PublicEnquiriesRouterOptions = {}): Router => {
  const router = Router();
  const windowMs = options.rateLimitWindowMs ?? 60_000;
  const max = options.rateLimitMax ?? 15;

  const perInstituteLimiter = rateLimit({
    windowMs,
    max,
    enabled: options.rateLimitEnabled,
    getKey: (req) =>
      `pub-enq:${req.ip ?? 'unknown'}:${String(req.params.instituteSlug ?? '').toLowerCase()}`,
  });

  const perIpLimiter = rateLimit({
    windowMs,
    max: max * 2,
    enabled: options.rateLimitEnabled,
    getKey: (req) => `pub-enq-ip:${req.ip ?? 'unknown'}`,
  });

  const controller = createPublicEnquiriesController(options.service ?? enquiriesService);

  router.post(
    '/:instituteSlug/enquiries',
    perIpLimiter,
    perInstituteLimiter,
    enforcePayloadLimit,
    controller.submit,
  );

  return router;
};

export const publicEnquiriesRouter = createPublicEnquiriesRouter();
