export { createEnquiriesRouter, enquiriesRouter, type EnquiriesRouterOptions } from './enquiries.routes.js';
export { createEnquiriesService, enquiriesService, type EnquiriesService } from './enquiries.service.js';
export {
  createPublicEnquiriesRouter,
  publicEnquiriesRouter,
  type PublicEnquiriesRouterOptions,
} from './public-enquiries.routes.js';
export type { PublicEnquiryParams, SubmitPublicEnquiryInput } from './public-enquiries.schema.js';
export type {
  EnquirySource,
  EnquiryStatus,
  FollowupStatus,
  InteractionType,
  PaginatedEnquiries,
  PublicEnquirySubmission,
  PublicEnquirySubmissionResult,
  StudentEnquiry,
  StudentEnquiryFollowup,
} from './enquiries.types.js';
