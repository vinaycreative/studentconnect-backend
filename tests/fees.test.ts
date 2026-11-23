import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createFeesController } from '../src/modules/fees/fees.controller.js';
import { createFeesService } from '../src/modules/fees/fees.service.js';
import { errorHandler } from '../src/shared/errors.js';
import { requireRole } from '../src/shared/tenant.js';
import type {
  FeeInstallmentRecord,
  FeePaymentRecord,
  FeeStructureRecord,
  FeesRepository,
  StudentFeeAllocationRecord,
} from '../src/modules/fees/fees.repository.js';
import type { AuthContext } from '../src/shared/express.d.js';

describe('Fees Module', () => {
  const dummyDb = {} as unknown as SupabaseClient;

  const validCourseId = 'a0000000-0000-4000-a000-000000000001';
  const validAcademicYearId = 'b0000000-0000-4000-a000-000000000001';
  const validStructureId = 'c0000000-0000-4000-a000-000000000001';
  const validStudentId = 'd0000000-0000-4000-a000-000000000001';
  const validAllocationId = 'e0000000-0000-4000-a000-000000000001';
  const validPaymentId = 'f0000000-0000-4000-a000-000000000001';

  function createMockRepo(overrides: Partial<FeesRepository> = {}): FeesRepository {
    const structures: FeeStructureRecord[] = [
      {
        id: validStructureId,
        institute_id: 'inst-1',
        branch_id: null,
        course_id: validCourseId,
        academic_year_id: validAcademicYearId,
        name: 'Class 11 Annual Fee',
        total_amount: 50000,
        currency: 'INR',
        description: 'Complete academic fee',
        status: 'active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        components: [
          { id: 'comp-1', fee_structure_id: validStructureId, name: 'Tuition Fee', amount: 40000, created_at: new Date().toISOString() },
          { id: 'comp-2', fee_structure_id: validStructureId, name: 'Lab Fee', amount: 10000, created_at: new Date().toISOString() },
        ],
      },
    ];

    const allocations: StudentFeeAllocationRecord[] = [
      {
        id: validAllocationId,
        institute_id: 'inst-1',
        student_id: validStudentId,
        fee_structure_id: validStructureId,
        academic_year_id: validAcademicYearId,
        total_amount: 50000,
        discount_amount: 5000,
        final_amount: 45000,
        paid_amount: 20000,
        due_amount: 25000,
        status: 'partially_paid',
        notes: 'Merit scholarship applied',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        fee_structure: structures[0],
      },
    ];

    const installments: FeeInstallmentRecord[] = [
      {
        id: 'inst-inst-1',
        institute_id: 'inst-1',
        allocation_id: validAllocationId,
        installment_number: 1,
        title: 'Term 1',
        amount: 22500,
        due_date: '2026-06-30',
        paid_amount: 20000,
        status: 'partially_paid',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      {
        id: 'inst-inst-2',
        institute_id: 'inst-1',
        allocation_id: validAllocationId,
        installment_number: 2,
        title: 'Term 2',
        amount: 22500,
        due_date: '2026-11-30',
        paid_amount: 0,
        status: 'pending',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    const payments: FeePaymentRecord[] = [
      {
        id: validPaymentId,
        institute_id: 'inst-1',
        allocation_id: validAllocationId,
        installment_id: 'inst-inst-1',
        student_id: validStudentId,
        receipt_number: 'REC-2026-0001',
        amount_paid: 20000,
        payment_method: 'upi',
        transaction_reference: 'UPI123456789',
        payment_date: '2026-06-15',
        collected_by: 'user-admin',
        notes: 'First installment partial',
        created_at: new Date().toISOString(),
        student: {
          id: validStudentId,
          admission_number: 'ADM-2026-0001',
          first_name: 'Aarav',
          last_name: 'Patil',
        },
      },
    ];

    return {
      listFeeStructures: async () => structures,
      createFeeStructure: async (_instId, input) => ({
        id: 'c0000000-0000-4000-a000-000000000002',
        institute_id: 'inst-1',
        branch_id: input.branchId ?? null,
        course_id: input.courseId,
        academic_year_id: input.academicYearId,
        name: input.name,
        total_amount: input.totalAmount,
        currency: 'INR',
        description: input.description ?? null,
        status: 'active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        components: input.components?.map((c, i) => ({
          id: `comp-new-${i}`,
          fee_structure_id: 'c0000000-0000-4000-a000-000000000002',
          name: c.name,
          amount: c.amount,
          created_at: new Date().toISOString(),
        })),
      }),
      getFeeStructureById: async (_instId, id) => structures.find((s) => s.id === id) ?? null,
      allocateFee: async (_instId, input, total, final) => ({
        id: 'e0000000-0000-4000-a000-000000000002',
        institute_id: 'inst-1',
        student_id: input.studentId,
        fee_structure_id: input.feeStructureId,
        academic_year_id: input.academicYearId,
        total_amount: total,
        discount_amount: input.discountAmount ?? 0,
        final_amount: final,
        paid_amount: 0,
        due_amount: final,
        status: 'unpaid',
        notes: input.notes ?? null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
      createInstallments: async () => installments,
      getAllocationById: async (_instId, id) => allocations.find((a) => a.id === id) ?? null,
      getAllocationsByStudent: async () => allocations,
      getInstallmentsByAllocation: async () => installments,
      getInstallmentById: async (_instId, id) => installments.find((i) => i.id === id) ?? null,
      recordPayment: async (_instId, input, receipt) => ({
        id: 'f0000000-0000-4000-a000-000000000002',
        institute_id: 'inst-1',
        allocation_id: input.allocationId,
        installment_id: input.installmentId ?? null,
        student_id: input.studentId,
        receipt_number: receipt,
        amount_paid: input.amountPaid,
        payment_method: input.paymentMethod,
        transaction_reference: input.transactionReference ?? null,
        payment_date: input.paymentDate ?? '2026-06-15',
        collected_by: 'user-admin',
        notes: input.notes ?? null,
        created_at: new Date().toISOString(),
        student: {
          id: input.studentId,
          admission_number: 'ADM-2026-0001',
          first_name: 'Aarav',
          last_name: 'Patil',
        },
      }),
      updateAllocationPaidAmount: async () => {},
      updateInstallmentPaidAmount: async () => {},
      listPayments: async () => ({ payments, total: payments.length }),
      getPaymentById: async (_instId, id) => payments.find((p) => p.id === id) ?? null,
      listPendingFees: async () => ({ allocations, total: allocations.length }),
      getSummaryReport: async () => ({
        totalExpected: 45000,
        totalCollected: 20000,
        totalOutstanding: 25000,
        totalTransactions: 1,
      }),
      ...overrides,
    };
  }

  function createTestApp(options: {
    repo?: FeesRepository;
    authContext?: AuthContext;
  } = {}) {
    const app = express();
    app.use(express.json());

    app.use((req, _res, next) => {
      if (options.authContext) {
        req.auth = { ...options.authContext };
      }
      next();
    });

    const repo = options.repo ?? createMockRepo();
    const service = createFeesService(repo);
    const controller = createFeesController(() => service);

    app.get('/v1/fees/structures', controller.listFeeStructures);
    app.post('/v1/fees/structures', requireRole(['institute_admin', 'staff']), controller.createFeeStructure);
    app.get('/v1/fees/structures/:id', controller.getFeeStructure);

    app.post('/v1/fees/allocations', requireRole(['institute_admin', 'staff']), controller.allocateFee);
    app.get('/v1/fees/students/:studentId', controller.getStudentFees);

    app.post('/v1/fees/payments', requireRole(['institute_admin', 'staff']), controller.recordPayment);
    app.get('/v1/fees/payments', controller.listPayments);
    app.get('/v1/fees/payments/:id/receipt', controller.getPaymentReceipt);

    app.get('/v1/fees/pending', requireRole(['institute_admin', 'staff', 'teacher']), controller.listPendingFees);
    app.get('/v1/fees/reports/summary', requireRole(['institute_admin', 'staff']), controller.getSummaryReport);

    app.use(errorHandler);
    return app;
  }

  describe('Fee Structures API', () => {
    it('lists fee structures', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app).get('/v1/fees/structures');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data[0].name).toBe('Class 11 Annual Fee');
    });

    it('creates a fee structure with valid components', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/fees/structures')
        .send({
          name: 'Class 12 Annual Fee',
          courseId: validCourseId,
          academicYearId: validAcademicYearId,
          totalAmount: 60000,
          components: [
            { name: 'Tuition Fee', amount: 50000 },
            { name: 'Lab Fee', amount: 10000 },
          ],
        });

      expect(res.status).toBe(201);
      expect(res.body.data.name).toBe('Class 12 Annual Fee');
      expect(res.body.data.components).toHaveLength(2);
    });

    it('rejects fee structure when components sum does not match total amount (400)', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/fees/structures')
        .send({
          name: 'Invalid Fee Structure',
          courseId: validCourseId,
          academicYearId: validAcademicYearId,
          totalAmount: 60000,
          components: [
            { name: 'Tuition Fee', amount: 40000 }, // only 40,000 vs 60,000 total
          ],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('COMPONENT_SUM_MISMATCH');
    });
  });

  describe('Fee Allocations & Balances API', () => {
    it('allocates fee structure to student with discount and installments', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/fees/allocations')
        .send({
          studentId: validStudentId,
          feeStructureId: validStructureId,
          academicYearId: validAcademicYearId,
          discountAmount: 5000,
          notes: 'Early bird discount',
          installments: [
            { installmentNumber: 1, title: 'Installment 1', amount: 22500, dueDate: '2026-06-30' },
            { installmentNumber: 2, title: 'Installment 2', amount: 22500, dueDate: '2026-12-31' },
          ],
        });

      expect(res.status).toBe(201);
      expect(res.body.data.allocation.final_amount).toBe(45000);
      expect(res.body.data.installments).toHaveLength(2);
    });

    it('rejects allocation when discount exceeds total fee (400)', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/fees/allocations')
        .send({
          studentId: validStudentId,
          feeStructureId: validStructureId,
          academicYearId: validAcademicYearId,
          discountAmount: 999999, // exceeds 50,000
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('DISCOUNT_EXCEEDS_TOTAL');
    });

    it('gets complete fee profile and summary for student', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app).get(`/v1/fees/students/${validStudentId}`);
      expect(res.status).toBe(200);
      expect(res.body.data.summary).toEqual({
        totalAllocated: 45000,
        totalPaid: 20000,
        totalDue: 25000,
      });
      expect(res.body.data.allocations[0].installments).toHaveLength(2);
      expect(res.body.data.payments).toHaveLength(1);
    });
  });

  describe('Payments & Receipts API', () => {
    it('records a fee payment successfully', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/fees/payments')
        .send({
          studentId: validStudentId,
          allocationId: validAllocationId,
          amountPaid: 10000,
          paymentMethod: 'upi',
          transactionReference: 'UPI-TXN-999',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.amount_paid).toBe(10000);
      expect(res.body.data.receipt_number).toBeDefined();
    });

    it('rejects payment amount exceeding outstanding due balance (400)', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/fees/payments')
        .send({
          studentId: validStudentId,
          allocationId: validAllocationId,
          amountPaid: 50000, // Due balance is 25,000
          paymentMethod: 'cash',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PAYMENT_EXCEEDS_DUE');
    });

    it('generates a detailed printable fee receipt', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app).get(`/v1/fees/payments/${validPaymentId}/receipt`);
      expect(res.status).toBe(200);
      expect(res.body.data.receiptNumber).toBe('REC-2026-0001');
      expect(res.body.data.amountPaid).toBe(20000);
      expect(res.body.data.paymentMethod).toBe('upi');
      expect(res.body.data.student.fullName).toBe('Aarav Patil');
      expect(res.body.data.feeStructureName).toBe('Class 11 Annual Fee');
      expect(res.body.data.remainingBalance).toBe(25000);
    });
  });

  describe('Pending Fees & Summary Reports API', () => {
    it('lists students with pending fees', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'teacher@inst.com', instituteId: 'inst-1', role: 'teacher', db: dummyDb },
      });

      const res = await request(app).get('/v1/fees/pending');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data[0].due_amount).toBe(25000);
    });

    it('gets revenue summary metrics', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'admin@inst.com', instituteId: 'inst-1', role: 'institute_admin', db: dummyDb },
      });

      const res = await request(app).get('/v1/fees/reports/summary');
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        totalExpected: 45000,
        totalCollected: 20000,
        totalOutstanding: 25000,
        totalTransactions: 1,
      });
    });

    it('denies teachers from accessing revenue summary report (403)', async () => {
      const app = createTestApp({
        authContext: { userId: 'u2', email: 'teacher@inst.com', instituteId: 'inst-1', role: 'teacher', db: dummyDb },
      });

      const res = await request(app).get('/v1/fees/reports/summary');
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    });
  });
});
