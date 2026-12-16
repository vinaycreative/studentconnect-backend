import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import { agreementPaymentParamsSchema, collectionReportQuerySchema, createPaymentSchema, manualAllocationSchema, paymentParamsSchema, paymentQuerySchema, receiptParamsSchema, receiptQuerySchema } from './collections.schema.js';
import type { CollectionsService } from './collections.service.js';

const auth = (req: Request) => { if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required'); if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required'); return { token: req.instituteAuth.accessToken, context: req.instituteContext }; };
export const createCollectionsController = (service: CollectionsService) => ({
  create: async (req: Request, res: Response) => { const a = auth(req); const p = agreementPaymentParamsSchema.parse(req.params); const input = createPaymentSchema.parse(req.body); const result = await service.record(a.token, a.context, p.agreementId, input.branch_id, input); res.status(201).json({ data: result }); },
  list: async (req: Request, res: Response) => { const a = auth(req); const q = paymentQuerySchema.parse(req.query); const result = await service.list(a.token, a.context, q); res.json({ data: { payments: result.payments }, pagination: { total: result.total, limit: q.limit, offset: q.offset } }); },
  get: async (req: Request, res: Response) => { const a = auth(req); const p = paymentParamsSchema.parse(req.params); res.json({ data: { payment: await service.get(a.token, a.context, p.paymentId) } }); },
  confirm: async (req: Request, res: Response) => { const a = auth(req); const p = paymentParamsSchema.parse(req.params); res.json({ data: await service.confirm(a.token, a.context, p.paymentId) }); },
  allocate: async (req: Request, res: Response) => { const a = auth(req); const p = paymentParamsSchema.parse(req.params); const input = manualAllocationSchema.parse(req.body); res.json({ data: await service.allocate(a.token, a.context, p.paymentId, input) }); },
  receipts: async (req: Request, res: Response) => { const a = auth(req); const q = receiptQuerySchema.parse(req.query); const result = await service.receipts(a.token, a.context, q); res.json({ data: { receipts: result.receipts }, pagination: { total: result.total, limit: q.limit, offset: q.offset } }); },
  receipt: async (req: Request, res: Response) => { const a = auth(req); const p = receiptParamsSchema.parse(req.params); res.json({ data: { receipt: await service.receipt(a.token, a.context, p.receiptId) } }); },
  paymentReceipt: async (req: Request, res: Response) => { const a = auth(req); const p = paymentParamsSchema.parse(req.params); res.json({ data: { receipt: await service.paymentReceipt(a.token, a.context, p.paymentId) } }); },
  report: async (req: Request, res: Response) => { const a = auth(req); const q = collectionReportQuerySchema.parse(req.query); res.json({ data: await service.report(a.token, a.context, q) }); },
});
