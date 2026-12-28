import { Router, type Request } from 'express';
import { z } from 'zod';
import { resolveBranchAccess } from '../../../middleware/branch-access.middleware.js';
import { requireInstituteAuthorization } from '../../../middleware/institute-authorization.middleware.js';
import { loadInstituteAuthorization } from '../../../middleware/institute-rbac.middleware.js';
import {
  cancelRequestSchema,
  communicationPreviewSchema,
  listRecipientsQuerySchema,
  listRequestsQuerySchema,
  rescheduleRequestSchema,
  submitCommunicationRequestSchema,
} from './contracts.js';
import {
  cancelCommunicationRequest,
  getCommunicationRequestById,
  listCommunicationRequests,
  listRequestRecipients,
  previewCommunication,
  estimateCommunicationCost,
  rescheduleCommunicationRequest,
  submitCommunicationRequest,
} from './requests.service.js';
import type { ManualAudienceActor } from './targeting.js';

export const communicationRequestsRouter = Router({ mergeParams: true });

const readAuth = requireInstituteAuthorization({ permissions: ['communication.requests.read'] });
const sendAuth = requireInstituteAuthorization({ permissions: ['communication.requests.send'] });
const idParam = (req: Request) => z.uuid().parse(req.params.requestId);

const actorFrom = async (req: Request): Promise<ManualAudienceActor> => {
  const ctx = req.instituteContext!;
  const branchAccess = await resolveBranchAccess(req.instituteAuth!.accessToken, ctx);
  const rbac = req.instituteRbac ?? await loadInstituteAuthorization(req.instituteAuth!.accessToken, ctx);
  const canReadEnquiries = ctx.isOwner
    || rbac.permissions.includes('student.enquiries.read')
    || rbac.permissions.includes('student.enquiries.manage');
  return {
    instituteId: ctx.instituteId,
    memberId: ctx.memberId,
    isOwner: ctx.isOwner,
    branchAccessType: ctx.branchAccessType,
    accessibleBranchIds: branchAccess.allowedBranchIds,
    canReadEnquiries,
    permissions: rbac.permissions,
  };
};

communicationRequestsRouter.post('/communication/preview', ...readAuth, async (req, res) => {
  const body = communicationPreviewSchema.parse(req.body);
  const data = await previewCommunication(await actorFrom(req), body);
  res.json({ data });
});

communicationRequestsRouter.post('/communication/cost-estimate', ...readAuth, async (req, res) => {
  const body = communicationPreviewSchema.parse(req.body);
  const data = await estimateCommunicationCost(await actorFrom(req), body);
  res.json({ data });
});

communicationRequestsRouter.post('/communication/requests', ...sendAuth, async (req, res) => {
  const body = submitCommunicationRequestSchema.parse(req.body);
  const data = await submitCommunicationRequest(await actorFrom(req), body);
  res.status(data.already_exists ? 200 : 201).json({ data });
});

communicationRequestsRouter.get('/communication/requests', ...readAuth, async (req, res) => {
  const query = listRequestsQuerySchema.parse(req.query);
  const data = await listCommunicationRequests(req.instituteContext!.instituteId, query);
  res.json({ data });
});

communicationRequestsRouter.get('/communication/requests/:requestId', ...readAuth, async (req, res) => {
  const data = await getCommunicationRequestById(req.instituteContext!.instituteId, idParam(req));
  res.json({ data });
});

communicationRequestsRouter.get('/communication/requests/:requestId/recipients', ...readAuth, async (req, res) => {
  const query = listRecipientsQuerySchema.parse(req.query);
  const data = await listRequestRecipients(req.instituteContext!.instituteId, idParam(req), query);
  res.json({ data });
});

communicationRequestsRouter.post('/communication/requests/:requestId/cancel', ...sendAuth, async (req, res) => {
  const body = cancelRequestSchema.parse(req.body ?? {});
  const ctx = req.instituteContext!;
  const data = await cancelCommunicationRequest(ctx.instituteId, ctx.memberId, idParam(req), body.reason);
  res.json({ data });
});

communicationRequestsRouter.post('/communication/requests/:requestId/reschedule', ...sendAuth, async (req, res) => {
  const body = rescheduleRequestSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await rescheduleCommunicationRequest(
    ctx.instituteId,
    ctx.memberId,
    idParam(req),
    body.scheduled_at,
    body.expected_schedule_revision,
  );
  res.json({ data });
});
