import express, { type RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createAdmissionDraftsRouter } from '../src/modules/students/admission-drafts/drafts.routes.js';
import {
  completeDraftSchema,
  createDraftSchema,
  draftIntendedPaymentSchema,
  updateDraftSchema,
} from '../src/modules/students/admission-drafts/drafts.schema.js';
import type { AdmissionDraftsService } from '../src/modules/students/admission-drafts/drafts.service.js';

const instituteId = randomUUID();
const auth: RequestHandler = (req, _res, next) => {
  req.instituteAuth = { accessToken: 'token', authId: 'a', sessionId: 's' };
  next();
};
const context: RequestHandler = (req, _res, next) => {
  req.instituteContext = {
    instituteId,
    memberId: randomUUID(),
    branchAccessType: 'all',
    isOwner: true,
    instituteStatus: 'active',
  };
  req.instituteRbac = {
    instituteId,
    memberId: req.instituteContext.memberId,
    isOwner: true,
    roles: [],
    permissions: ['student.enrollments.read', 'student.enrollments.manage'],
  };
  next();
};
const pass: RequestHandler = (_req, _res, next) => next();

describe('Milestone 02 — BE-11 admission drafts unit contracts', () => {
  it('accepts incomplete step-1 direct, enquiry, and existing_student drafts', () => {
    const direct = createDraftSchema.parse({
      student_payload: { first_name: 'Asha' },
      current_step: 1,
    });
    expect(direct.entry_type).toBe('direct');
    expect(direct.current_step).toBe(1);

    const enquiry = createDraftSchema.parse({
      entry_type: 'enquiry',
      enquiry_id: randomUUID(),
      current_step: 2,
      course_id: randomUUID(),
      branch_id: randomUUID(),
    });
    expect(enquiry.entry_type).toBe('enquiry');

    const existing = createDraftSchema.parse({
      entry_type: 'existing_student',
      student_id: randomUUID(),
      current_step: 3,
      fee_payload: { discount_type: 'fixed', discount_value: 250 },
      intended_payment_payload: {
        collect_now: true,
        amount: 1000,
        payment_method: 'upi',
        transaction_reference: 'UTR-DRAFT',
      },
    });
    expect(existing.entry_type).toBe('existing_student');
  });

  it('rejects mismatched entry references, sensitive payment credentials, and empty updates', () => {
    expect(() =>
      createDraftSchema.parse({
        entry_type: 'direct',
        enquiry_id: randomUUID(),
      }),
    ).toThrow('Direct admission drafts cannot specify enquiry_id or student_id');

    expect(() =>
      createDraftSchema.parse({
        entry_type: 'enquiry',
      }),
    ).toThrow('enquiry_id is required');

    expect(() =>
      createDraftSchema.parse({
        entry_type: 'existing_student',
      }),
    ).toThrow('student_id is required');

    expect(() =>
      draftIntendedPaymentSchema.parse({
        collect_now: true,
        payment_method: 'card',
        payment_details: { card_number: '4111111111111111', cvv: '123' },
      }),
    ).toThrow('Sensitive payment or banking credentials');

    expect(() =>
      draftIntendedPaymentSchema.parse({
        payment_method: 'upi',
        payment_details: { nested: { upi_pin: '1234' } },
      }),
    ).toThrow('Sensitive payment or banking credentials');

    expect(() =>
      updateDraftSchema.parse({
        expected_revision: 2,
      }),
    ).toThrow('At least one draft field is required');

    expect(() =>
      completeDraftSchema.parse({
        idempotency_key: 'short',
      }),
    ).toThrow();
  });

  it('preserves standard response envelopes across draft routes', async () => {
    const draftId = randomUUID();
    const service = {
      create: async () => ({ draft: { id: draftId, status: 'draft', revision: 1 }, replayed: false }),
      list: async () => ({ drafts: [{ id: draftId }], total: 1 }),
      get: async () => ({ id: draftId, status: 'draft', revision: 1 }),
      update: async () => ({ id: draftId, status: 'draft', revision: 2 }),
      discard: async () => ({ id: draftId, status: 'discarded', revision: 3 }),
      complete: async () => ({
        enrollment: { id: 'enr-1' },
        student_id: 'stu-1',
        fee_agreement_id: 'agr-1',
        draft: { id: draftId, status: 'completed' },
        replayed: false,
      }),
    } as unknown as AdmissionDraftsService;

    const router = createAdmissionDraftsRouter({
      service,
      authMiddleware: auth,
      contextMiddleware: context,
      subscriptionMiddleware: pass,
      academicFeatureMiddleware: pass,
      feesFeatureMiddleware: pass,
    });
    const app = express();
    app.use(express.json());
    app.use('/v1/institutes/:instituteId/admission-drafts', router);
    app.use(errorHandler);

    const created = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts`)
      .send({ student_payload: { first_name: 'Asha' } });
    expect(created.status).toBe(201);
    expect(created.body.data.draft.id).toBe(draftId);

    const listed = await request(app).get(`/v1/institutes/${instituteId}/admission-drafts`);
    expect(listed.status).toBe(200);
    expect(listed.body.pagination.total).toBe(1);

    const fetched = await request(app).get(`/v1/institutes/${instituteId}/admission-drafts/${draftId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.data.draft.id).toBe(draftId);

    const updated = await request(app)
      .patch(`/v1/institutes/${instituteId}/admission-drafts/${draftId}`)
      .send({ current_step: 2, expected_revision: 1 });
    expect(updated.status).toBe(200);
    expect(updated.body.data.draft.revision).toBe(2);

    const completed = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${draftId}/complete`)
      .send({ idempotency_key: 'draft-complete-001' });
    expect(completed.status).toBe(201);
    expect(completed.body.data.fee_agreement_id).toBe('agr-1');

    const discarded = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${draftId}/discard`)
      .send({ reason: 'Cancelled by applicant' });
    expect(discarded.status).toBe(200);
    expect(discarded.body.data.draft.status).toBe('discarded');
  });
});
