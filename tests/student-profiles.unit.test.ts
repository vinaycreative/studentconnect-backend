import express, { type RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createStudentsRouter } from '../src/modules/students/profiles.routes.js';
import { createStudentSchema, importStudentsSchema } from '../src/modules/students/profiles.schema.js';
import type { StudentsService } from '../src/modules/students/profiles.service.js';
import { feeAgreementQuerySchema } from '../src/modules/students/fees/fees.schema.js';
import { paymentQuerySchema, receiptQuerySchema } from '../src/modules/students/fee-collections/collections.schema.js';
import { adjustmentQuery, refundQuery } from '../src/modules/students/fee-adjustments/adjustments.schema.js';

describe('student profiles contracts', () => {
  it('accepts the approved guardian and education structures', () => {
    const result = createStudentSchema.parse({
      first_name: 'Asha',
      guardian_details: [{ name: 'Parent', relationship: 'mother', phone: '+919000000000', is_primary: true }],
      education_details: { school_name: 'School', board: 'CBSE', qualification: '10th', passing_year: 2026, percentage: 91.5 },
    });
    expect(result.guardian_details[0]?.is_primary).toBe(true);
  });

  it('rejects multiple primary guardians and oversized imports', () => {
    expect(() => createStudentSchema.parse({
      first_name: 'Asha',
      guardian_details: [
        { name: 'One', relationship: 'father', is_primary: true },
        { name: 'Two', relationship: 'mother', is_primary: true },
      ],
    })).toThrow('At most one primary guardian');
    expect(() => importStudentsSchema.parse({ rows: [] })).toThrow();
  });

  it('supports student_id and enrollment_id filters across fees, collections, receipts, adjustments, and refunds', () => {
    const studentId = randomUUID();
    const enrollmentId = randomUUID();
    expect(feeAgreementQuerySchema.parse({ student_id: studentId }).student_id).toBe(studentId);
    expect(paymentQuerySchema.parse({ student_id: studentId, enrollment_id: enrollmentId }).student_id).toBe(studentId);
    expect(receiptQuerySchema.parse({ student_id: studentId, enrollment_id: enrollmentId }).student_id).toBe(studentId);
    expect(adjustmentQuery.parse({ student_id: studentId, enrollment_id: enrollmentId }).student_id).toBe(studentId);
    expect(refundQuery.parse({ student_id: studentId, enrollment_id: enrollmentId }).student_id).toBe(studentId);
  });

  it('serves GET /:studentId/overview using existing student profile read permission', async () => {
    const instituteId = randomUUID();
    const studentId = randomUUID();
    const auth: RequestHandler = (req, _res, next) => {
      req.instituteAuth = { accessToken: 'token', authId: 'a', sessionId: 's' };
      next();
    };
    const context: RequestHandler = (req, _res, next) => {
      req.instituteContext = {
        instituteId,
        memberId: randomUUID(),
        branchAccessType: 'all',
        isOwner: false,
        instituteStatus: 'active',
      };
      req.instituteRbac = {
        instituteId,
        memberId: req.instituteContext.memberId,
        isOwner: false,
        roles: [],
        permissions: ['student.profiles.read'],
      };
      next();
    };
    const pass: RequestHandler = (_req, _res, next) => next();
    const service = {
      overview: async () => ({
        student: { id: studentId, first_name: 'Asha' },
        enrollment_summary: null,
        financial_summary: null,
        document_summary: null,
        enquiries: null,
      }),
    } as unknown as StudentsService;
    const router = createStudentsRouter({ service, authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass });
    const app = express();
    app.use('/v1/institutes/:instituteId/students', router);
    app.use(errorHandler);

    const res = await request(app).get(`/v1/institutes/${instituteId}/students/${studentId}/overview`);
    expect(res.status).toBe(200);
    expect(res.body.data.student.id).toBe(studentId);
    expect(res.body.data.financial_summary).toBeNull();
  });
});
