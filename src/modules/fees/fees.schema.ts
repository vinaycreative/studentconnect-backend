import { z } from 'zod';

export const feeComponentSchema = z.object({
  name: z.string().trim().min(1, 'Component name is required').max(50),
  amount: z.coerce.number().positive('Component amount must be positive'),
});

export const createFeeStructureSchema = z.object({
  name: z.string().trim().min(2, 'Fee structure name must be at least 2 characters').max(100),
  courseId: z.string().uuid('Invalid course ID'),
  academicYearId: z.string().uuid('Invalid academic year ID'),
  branchId: z.string().uuid().optional(),
  totalAmount: z.coerce.number().nonnegative('Total amount must be non-negative'),
  description: z.string().trim().max(500).optional(),
  components: z.array(feeComponentSchema).optional(),
});

export const feeInstallmentInputSchema = z.object({
  installmentNumber: z.coerce.number().int().min(1),
  title: z.string().trim().min(1).max(50),
  amount: z.coerce.number().positive('Installment amount must be positive'),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format YYYY-MM-DD'),
});

export const allocateFeeSchema = z.object({
  studentId: z.string().uuid('Invalid student ID'),
  feeStructureId: z.string().uuid('Invalid fee structure ID'),
  academicYearId: z.string().uuid('Invalid academic year ID'),
  discountAmount: z.coerce.number().nonnegative('Discount must be non-negative').default(0),
  notes: z.string().trim().max(500).optional(),
  installments: z.array(feeInstallmentInputSchema).optional(),
});

export const recordPaymentSchema = z.object({
  studentId: z.string().uuid('Invalid student ID'),
  allocationId: z.string().uuid('Invalid allocation ID'),
  installmentId: z.string().uuid().optional(),
  amountPaid: z.coerce.number().positive('Payment amount must be greater than zero'),
  paymentMethod: z.enum(['cash', 'upi', 'card', 'net_banking', 'cheque', 'other']),
  transactionReference: z.string().trim().max(100).optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format YYYY-MM-DD').optional(),
  notes: z.string().trim().max(500).optional(),
});

export const listPaymentsQuerySchema = z.object({
  studentId: z.string().uuid().optional(),
  allocationId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const listPendingFeesQuerySchema = z.object({
  status: z.enum(['unpaid', 'partially_paid']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const summaryReportQuerySchema = z.object({
  academicYearId: z.string().uuid().optional(),
});

export type FeeComponentInput = z.infer<typeof feeComponentSchema>;
export type CreateFeeStructureInput = z.infer<typeof createFeeStructureSchema>;
export type FeeInstallmentInput = z.infer<typeof feeInstallmentInputSchema>;
export type AllocateFeeInput = z.infer<typeof allocateFeeSchema>;
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;
export type ListPendingFeesQuery = z.infer<typeof listPendingFeesQuerySchema>;
export type SummaryReportQuery = z.infer<typeof summaryReportQuerySchema>;
