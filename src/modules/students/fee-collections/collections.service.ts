import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import * as repository from './collections.repository.js';
import type { CreatePaymentInput, ManualAllocationInput, PaymentQuery, ReceiptQuery } from './collections.schema.js';

export const createCollectionsService = () => ({
  record: (token: string, context: InstituteContext, agreementId: string, branchId: string, input: CreatePaymentInput) => repository.recordPaymentWithBranch(token, context.instituteId, agreementId, branchId, input),
  confirm: (token: string, context: InstituteContext, paymentId: string) => repository.confirmPayment(token, context.instituteId, paymentId),
  allocate: (token: string, context: InstituteContext, paymentId: string, input: ManualAllocationInput) => repository.allocatePayment(token, context.instituteId, paymentId, input),
  list: (token: string, context: InstituteContext, query: PaymentQuery) => repository.listPayments(token, context.instituteId, query),
  get: async (token: string, context: InstituteContext, paymentId: string) => { const result = await repository.getPayment(token, context.instituteId, paymentId); if (!result) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found'); return result; },
  receipts: (token: string, context: InstituteContext, query: ReceiptQuery) => repository.listReceipts(token, context.instituteId, query),
  receipt: async (token: string, context: InstituteContext, receiptId: string) => { const result = await repository.getReceipt(token, context.instituteId, receiptId); if (!result) throw new AppError(404, 'RECEIPT_NOT_FOUND', 'Receipt not found'); return result; },
  paymentReceipt: async (token: string, context: InstituteContext, paymentId: string) => { const result = await repository.getReceiptByPayment(token, context.instituteId, paymentId); if (!result) throw new AppError(404, 'RECEIPT_NOT_FOUND', 'Receipt not found'); return result; },
  report: (token: string, context: InstituteContext, query: Pick<PaymentQuery, 'branch_id' | 'from' | 'to'>) => repository.collectionReport(token, context.instituteId, query),
});

export type CollectionsService = ReturnType<typeof createCollectionsService>;
export const collectionsService = createCollectionsService();
