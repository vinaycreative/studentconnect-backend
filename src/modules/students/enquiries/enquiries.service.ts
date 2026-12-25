import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertInstituteActive } from '../../academic/academic.helper.js';
import * as repo from './enquiries.repository.js';
import type { CreateEnquiryInput, CreateFollowupInput, ListEnquiriesQuery, UpdateEnquiryInput, UpdateFollowupInput } from './enquiries.schema.js';
import type { SubmitPublicEnquiryInput, SubmitWebsiteEnquiryInput } from './public-enquiries.schema.js';

export const createEnquiriesService = () => ({
  list: (token: string, context: InstituteContext, query: ListEnquiriesQuery) => repo.listEnquiries(token, context.instituteId, query),
  get: async (token: string, context: InstituteContext, id: string) => { const result = await repo.findEnquiry(token, context.instituteId, id); if (!result) throw new AppError(404, 'ENQUIRY_NOT_FOUND', 'Enquiry not found in this institute'); return result; },
  create: async (token: string, context: InstituteContext, input: CreateEnquiryInput) => { assertInstituteActive(context, 'Institute must be active to create enquiries'); const result = await repo.createEnquiry(token, context.instituteId, input); if (!result) throw new AppError(500, 'ENQUIRY_OPERATION_FAILED', 'Unable to create enquiry'); return result; },
  update: async (token: string, context: InstituteContext, id: string, input: UpdateEnquiryInput) => { assertInstituteActive(context, 'Institute must be active to update enquiries'); const result = await repo.updateEnquiry(token, context.instituteId, id, input); if (!result) throw new AppError(404, 'ENQUIRY_NOT_FOUND', 'Enquiry not found in this institute'); return result; },
  followups: async (token: string, context: InstituteContext, enquiryId: string) => { await assertEnquiry(token, context, enquiryId); return repo.listFollowups(token, context.instituteId, enquiryId); },
  createFollowup: async (token: string, context: InstituteContext, enquiryId: string, input: CreateFollowupInput) => { assertInstituteActive(context, 'Institute must be active to create follow-ups'); await assertEnquiry(token, context, enquiryId); return repo.createFollowup(token, context.instituteId, enquiryId, input); },
  updateFollowup: async (token: string, context: InstituteContext, enquiryId: string, followupId: string, input: UpdateFollowupInput) => { assertInstituteActive(context, 'Institute must be active to update follow-ups'); await assertEnquiry(token, context, enquiryId); return repo.updateFollowup(token, context.instituteId, enquiryId, followupId, input); },
  submitPublic: (instituteSlug: string, input: SubmitPublicEnquiryInput) => repo.submitPublicEnquiry(instituteSlug, input),
  submitWebsitePublic: (input:SubmitWebsiteEnquiryInput) => repo.submitWebsitePublicEnquiry(input),
});

async function assertEnquiry(token: string, context: InstituteContext, id: string) { const result = await repo.findEnquiry(token, context.instituteId, id); if (!result) throw new AppError(404, 'ENQUIRY_NOT_FOUND', 'Enquiry not found in this institute'); return result; }
export type EnquiriesService = ReturnType<typeof createEnquiriesService>;
export const enquiriesService = createEnquiriesService();
