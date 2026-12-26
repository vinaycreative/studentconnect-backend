import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireInstituteAuthorization } from '../../../middleware/institute-authorization.middleware.js';
import {
  cancelDelivery,
  cancelDeliverySchema,
  getDeliveryById,
  listDeliveries,
  listDeliveriesQuerySchema,
  listDeliveryAttempts,
  listDeliveryProviderEvents,
  manualRetryDelivery,
  requestDeliveryReconciliation,
} from './deliveries.service.js';

export const deliveriesRouter = Router({ mergeParams: true });

const readAuth = requireInstituteAuthorization({ permissions: ['communication.deliveries.read'] });
const manageAuth = requireInstituteAuthorization({ permissions: ['communication.deliveries.manage'] });
const idParam = (req: Request) => z.uuid().parse(req.params.deliveryId);

deliveriesRouter.get('/communication/deliveries', ...readAuth, async (req, res) => {
  const query = listDeliveriesQuerySchema.parse(req.query);
  const data = await listDeliveries(req.instituteContext!.instituteId, query);
  res.json({ data });
});

deliveriesRouter.get('/communication/deliveries/:deliveryId', ...readAuth, async (req, res) => {
  const data = await getDeliveryById(req.instituteContext!.instituteId, idParam(req));
  res.json({ data });
});

deliveriesRouter.get('/communication/deliveries/:deliveryId/attempts', ...readAuth, async (req, res) => {
  const data = await listDeliveryAttempts(req.instituteContext!.instituteId, idParam(req));
  res.json({ data });
});

deliveriesRouter.get('/communication/deliveries/:deliveryId/events', ...readAuth, async (req, res) => {
  const data = await listDeliveryProviderEvents(req.instituteContext!.instituteId, idParam(req));
  res.json({ data });
});

deliveriesRouter.post('/communication/deliveries/:deliveryId/reconcile', ...manageAuth, async (req, res) => {
  const body = z.strictObject({ reason: z.string().trim().min(10).max(500) }).parse(req.body ?? {});
  const context = req.instituteContext!;
  const data = await requestDeliveryReconciliation(context.instituteId, idParam(req), context.memberId, body.reason);
  res.json({ data });
});

deliveriesRouter.post('/communication/deliveries/:deliveryId/retry', ...manageAuth, async (req, res) => {
  const ctx = req.instituteContext!;
  const data = await manualRetryDelivery(ctx.instituteId, ctx.memberId, idParam(req));
  res.json({ data });
});

deliveriesRouter.post('/communication/deliveries/:deliveryId/cancel', ...manageAuth, async (req, res) => {
  const body = cancelDeliverySchema.parse(req.body ?? {});
  const ctx = req.instituteContext!;
  const data = await cancelDelivery(ctx.instituteId, ctx.memberId, idParam(req), body.reason);
  res.json({ data });
});
