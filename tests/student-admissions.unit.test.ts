import express, { type RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createAdmissionsRouter } from '../src/modules/students/admissions/admissions.routes.js';
import { createAdmissionSchema } from '../src/modules/students/admissions/admissions.schema.js';
import type { AdmissionsService } from '../src/modules/students/admissions/admissions.service.js';
import { createCollectionsRouter } from '../src/modules/students/fee-collections/collections.routes.js';
import type { CollectionsService } from '../src/modules/students/fee-collections/collections.service.js';

const instituteId = randomUUID();
const courseId = randomUUID();
const branchId = randomUUID();
const auth: RequestHandler = (req, _res, next) => { req.instituteAuth = { accessToken: 'token', authId: 'a', sessionId: 's' }; next(); };
const context: RequestHandler = (req, _res, next) => { req.instituteContext = { instituteId, memberId: randomUUID(), branchAccessType: 'all', isOwner: true, instituteStatus: 'active' }; req.instituteRbac = { instituteId, memberId: req.instituteContext.memberId, isOwner: true, roles: [], permissions: ['student.enrollments.read', 'student.enrollments.manage', 'student.fees.read', 'student.fees.manage'] }; next(); };
const pass: RequestHandler = (_req, _res, next) => next();

describe('Milestone 02 — BE-03 / BE-10 admissions and enrollment', () => {
  it('requires an idempotency key and a direct student profile or enquiry', async () => {
    const service = { admit: async () => ({}), list: async () => ({ enrollments: [], total: 0 }), get: async () => ({}) } as unknown as AdmissionsService;
    const router = createAdmissionsRouter({ service, authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass, academicFeatureMiddleware: pass, feesFeatureMiddleware: pass });
    const app = express(); app.use(express.json()); app.use('/v1/institutes/:instituteId/admissions', router); app.use(errorHandler);
    const response = await request(app).post(`/v1/institutes/${instituteId}/admissions`).send({ course_id: courseId, branch_id: branchId });
    expect(response.status).toBe(400);
  });

  it('keeps admission and enrollment response envelopes stable', async () => {
    const service = { admit: async () => ({ enrollment: { id: 'enrollment' }, student_id: 'student', fee_agreement_id: 'agreement', replayed: false }), list: async () => ({ enrollments: [], total: 0 }), get: async () => ({ id: 'enrollment' }) } as unknown as AdmissionsService;
    const router = createAdmissionsRouter({ service, authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass, academicFeatureMiddleware: pass, feesFeatureMiddleware: pass });
    const app = express(); app.use(express.json()); app.use('/v1/institutes/:instituteId/admissions', router); app.use(errorHandler);
    const response = await request(app).post(`/v1/institutes/${instituteId}/admissions`).send({ course_id: courseId, branch_id: branchId, idempotency_key: 'admission-001', student: { first_name: 'Asha' } });
    expect(response.status).toBe(201); expect(response.body.data.enrollment.id).toBe('enrollment');
  });

  it('accepts full student profile, guardian, education, fee and installment payloads', () => {
    const parsed = createAdmissionSchema.parse({
      course_id: courseId,
      branch_id: branchId,
      idempotency_key: 'admission-full-001',
      admission_date: '2026-12-16',
      student: {
        first_name: 'Asha',
        last_name: 'Verma',
        date_of_birth: '2006-04-12',
        gender: 'female',
        email: 'asha@example.com',
        phone: '+919876543210',
        photo_url: 'https://cdn.example.com/photos/asha.jpg',
        blood_group: 'O+',
        address: '42 MG Road',
        city: 'Pune',
        state: 'MH',
        postal_code: '411001',
        notes: 'Scholarship candidate',
        notification_preferences: { sms: true, email: true, whatsapp: false },
        guardian_details: [
          { name: 'Rajesh Verma', relationship: 'father', phone: '+919876543211', email: 'rajesh@example.com', occupation: 'Engineer', is_primary: true },
          { name: 'Meera Verma', relationship: 'mother', phone: '+919876543212', occupation: 'Teacher', is_primary: false },
        ],
        education_details: {
          school_name: 'Delhi Public School',
          board: 'CBSE',
          qualification: '12th Science',
          passing_year: 2026,
          percentage: 94.5,
        },
      },
      discount_type: 'percentage',
      discount_value: 10,
      scholarship_amount: 500,
      additional_charges: [{ name: 'Lab Fee', amount: 19.99 }],
      installments: [
        { amount: 500.01, due_date: '2026-12-16', name: 'Admission' },
        { amount: 500, due_date: '2027-01-16', name: null },
      ],
    });
    expect(parsed.student?.blood_group).toBe('O+');
    expect(parsed.student?.guardian_details).toHaveLength(2);
    expect(parsed.student?.education_details?.percentage).toBe(94.5);
  });

  it('enforces student profile guardian/education, discount, precision and due date rules', () => {
    expect(() => createAdmissionSchema.parse({
      course_id: courseId,
      branch_id: branchId,
      idempotency_key: 'admission-err-001',
      student: {
        first_name: 'Asha',
        guardian_details: [
          { name: 'One', relationship: 'father', is_primary: true },
          { name: 'Two', relationship: 'mother', is_primary: true },
        ],
      },
    })).toThrow('At most one primary guardian');

    expect(() => createAdmissionSchema.parse({
      course_id: courseId,
      branch_id: branchId,
      idempotency_key: 'admission-err-002',
      student: { first_name: 'Asha', education_details: { percentage: 101 } },
    })).toThrow();

    expect(() => createAdmissionSchema.parse({
      course_id: courseId,
      branch_id: branchId,
      idempotency_key: 'admission-err-003',
      student: { first_name: 'Asha' },
      discount_value: 100,
    })).toThrow('discount_type is required');

    expect(() => createAdmissionSchema.parse({
      course_id: courseId,
      branch_id: branchId,
      idempotency_key: 'admission-err-004',
      admission_date: '2026-12-16',
      student: { first_name: 'Asha' },
      installments: [{ amount: 500, due_date: '2026-12-15' }],
    })).toThrow('due_date cannot precede admission_date');

    expect(() => createAdmissionSchema.parse({
      course_id: courseId,
      branch_id: branchId,
      idempotency_key: 'admission-err-005',
      student: { first_name: 'Asha' },
      installments: [{ amount: 100.123, due_date: '2026-12-16' }],
    })).toThrow('at most two decimal places');

    // Allows partial student completion without first_name when enquiry_id or student_id is present,
    // without injecting empty defaults for guardian_details/education_details.
    const enquiryPartial = createAdmissionSchema.parse({
      course_id: courseId,
      branch_id: branchId,
      enquiry_id: randomUUID(),
      idempotency_key: 'admission-enq-001',
      student: { address: 'Pune', blood_group: 'A+' },
      installments: [],
    });
    expect(enquiryPartial.student?.guardian_details).toBeUndefined();
    expect(enquiryPartial.student?.education_details).toBeUndefined();
  });

  it('resolves GET /payments/:paymentId/receipt using paymentId', async () => {
    const paymentId = randomUUID();
    const service = {
      paymentReceipt: async (_t: string, _c: unknown, id: string) => ({ id: 'rcp-1', payment_id: id, receipt_number: 'RCP-2026-000001' }),
    } as unknown as CollectionsService;
    const router = createCollectionsRouter({ service, authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass, featureMiddleware: pass });
    const app = express(); app.use('/v1/institutes/:instituteId', router); app.use(errorHandler);
    const response = await request(app).get(`/v1/institutes/${instituteId}/payments/${paymentId}/receipt`);
    expect(response.status).toBe(200);
    expect(response.body.data.receipt.payment_id).toBe(paymentId);
  });
});
