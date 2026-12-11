import { randomUUID } from 'node:crypto';
import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createEnquiriesRouter } from '../src/modules/students/enquiries/enquiries.routes.js';
import type { EnquiriesService } from '../src/modules/students/enquiries/enquiries.service.js';
import { createEnquirySchema, createFollowupSchema, listEnquiriesQuerySchema } from '../src/modules/students/enquiries/enquiries.schema.js';

const instituteId = randomUUID();
const enquiryId = randomUUID();
const auth: RequestHandler = (req, _res, next) => { req.instituteAuth = { accessToken: 'token', authId: randomUUID(), sessionId: randomUUID() }; next(); };
const context: RequestHandler = (req, _res, next) => { req.instituteContext = { instituteId, memberId: randomUUID(), branchAccessType: 'all', isOwner: true, instituteStatus: 'active' }; req.instituteRbac = { instituteId, memberId: req.instituteContext.memberId, isOwner: true, roles: [], permissions: ['student.enquiries.manage', 'student.enquiries.read'] }; next(); };
const pass: RequestHandler = (_req, _res, next) => next();

describe('Milestone 02 — BE-01 enquiry management', () => {
  it('validates contact methods, lifecycle fields, and follow-up scheduling', () => {
    expect(() => createEnquirySchema.parse({ student_name: 'A', source: 'phone' })).toThrow();
    expect(createEnquirySchema.parse({ student_name: ' A ', phone: ' 999 ', course_ids: [] }).student_name).toBe('A');
    expect(() => createEnquirySchema.parse({ student_name: 'A', phone: '9', course_ids: [enquiryId, enquiryId] })).toThrow();
    expect(() => createFollowupSchema.parse({ member_id: randomUUID(), interaction_type: 'call', status: 'pending' })).not.toThrow();
    expect(listEnquiriesQuerySchema.parse({ status: 'follow_up', limit: '10' })).toMatchObject({ status: 'follow_up', limit: 10, offset: 0 });
  });

  it('keeps the HTTP contract and response envelopes stable', async () => {
    const service = {
      list: async () => ({ enquiries: [], total: 0 }),
      get: async () => ({ id: enquiryId }),
      create: async () => ({ id: enquiryId }),
      update: async () => ({ id: enquiryId }),
      followups: async () => [],
      createFollowup: async () => ({ id: randomUUID() }),
      updateFollowup: async () => ({ id: randomUUID() }),
    } as unknown as EnquiriesService;
    const router = createEnquiriesRouter({ service, authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass, branchMiddleware: pass });
    const app = express(); app.use(express.json()); app.use('/v1/institutes/:instituteId/enquiries', router);
    const response = await request(app).post(`/v1/institutes/${instituteId}/enquiries`).send({ student_name: 'Student', phone: '999', source: 'walk_in' });
    expect(response.status).toBe(201); expect(response.body.data.enquiry.id).toBe(enquiryId);
  });
});
