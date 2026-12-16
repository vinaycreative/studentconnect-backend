import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  publicEnquiryParamsSchema,
  submitPublicEnquirySchema,
} from './public-enquiries.schema.js';
import type { EnquiriesService } from './enquiries.service.js';

export const createPublicEnquiriesController = (service: EnquiriesService) => ({
  submit: async (req: Request, res: Response) => {
    const { instituteSlug } = publicEnquiryParamsSchema.parse(req.params);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const headerIdempotency = req.header('idempotency-key')?.trim();
    const parsed = submitPublicEnquirySchema.parse({
      ...body,
      ...(body.idempotency_key === undefined && headerIdempotency
        ? { idempotency_key: headerIdempotency }
        : {}),
    });

    if (parsed.honeypot?.trim() || parsed.website_honeypot?.trim()) {
      throw new AppError(400, 'SPAM_DETECTED', 'Submission rejected');
    }

    const result = await service.submitPublic(instituteSlug, parsed);
    res.status(201).json({ data: result });
  },
});
