import { Router, type Request } from 'express';
import { z } from 'zod';
import { resolveBranchAccess } from '../../../middleware/branch-access.middleware.js';
import { requireInstituteAuthorization } from '../../../middleware/institute-authorization.middleware.js';
import {
  archiveAnnouncement,
  cancelAnnouncementSchedule,
  correctAnnouncement,
  createAnnouncementDraft,
  deleteAnnouncementDraft,
  getAnnouncementById,
  listAnnouncements,
  publishAnnouncement,
  scheduleAnnouncement,
  updateAnnouncementDraft,
  withdrawAnnouncement,
} from './announcements.service.js';
import { resolveAudience, type AudienceActor } from './audience.service.js';
import {
  audiencePreviewSchema,
  cancelScheduleSchema,
  correctAnnouncementSchema,
  createAnnouncementSchema,
  listAnnouncementsQuerySchema,
  publishAnnouncementSchema,
  scheduleAnnouncementSchema,
  updateAnnouncementSchema,
  withdrawAnnouncementSchema,
} from './contracts.js';

export const announcementsRouter = Router({ mergeParams: true });

const readAuth = requireInstituteAuthorization({ permissions: ['communication.announcements.read'] });
const manageAuth = requireInstituteAuthorization({ permissions: ['communication.announcements.manage'] });
const publishAuth = requireInstituteAuthorization({ permissions: ['communication.announcements.publish'] });

const idParam = (req: Request) => z.uuid().parse(req.params.id);

const actorFrom = async (req: Request): Promise<AudienceActor> => {
  const ctx = req.instituteContext!;
  const branchAccess = await resolveBranchAccess(req.instituteAuth!.accessToken, ctx);
  return {
    instituteId: ctx.instituteId,
    memberId: ctx.memberId,
    isOwner: ctx.isOwner,
    branchAccessType: ctx.branchAccessType,
    accessibleBranchIds: branchAccess.allowedBranchIds,
  };
};

announcementsRouter.post('/communication/audience-preview', ...readAuth, async (req, res) => {
  const body = audiencePreviewSchema.parse(req.body);
  const result = await resolveAudience({
    actor: await actorFrom(req),
    targets: body.targets,
    recipientCategories: body.recipient_categories,
    channels: body.channels,
  });
  res.json({
    data: {
      semantics: result.semantics,
      ...result.summary,
      informational_only: true,
    },
  });
});

announcementsRouter.get('/announcements', ...readAuth, async (req, res) => {
  const query = listAnnouncementsQuerySchema.parse(req.query);
  const data = await listAnnouncements(req.instituteContext!.instituteId, query);
  res.json({ data });
});

announcementsRouter.post('/announcements', ...manageAuth, async (req, res) => {
  const body = createAnnouncementSchema.parse(req.body);
  const data = await createAnnouncementDraft(await actorFrom(req), body);
  res.status(201).json({ data });
});

announcementsRouter.get('/announcements/:id', ...readAuth, async (req, res) => {
  const data = await getAnnouncementById(req.instituteContext!.instituteId, idParam(req));
  res.json({ data });
});

announcementsRouter.patch('/announcements/:id', ...manageAuth, async (req, res) => {
  const body = updateAnnouncementSchema.parse(req.body);
  const data = await updateAnnouncementDraft(await actorFrom(req), idParam(req), body);
  res.json({ data });
});

announcementsRouter.delete('/announcements/:id', ...manageAuth, async (req, res) => {
  const data = await deleteAnnouncementDraft(req.instituteContext!.instituteId, idParam(req));
  res.json({ data });
});

announcementsRouter.post('/announcements/:id/schedule', ...manageAuth, async (req, res) => {
  const body = scheduleAnnouncementSchema.parse(req.body);
  const data = await scheduleAnnouncement(await actorFrom(req), idParam(req), body.scheduled_at, body.expected_revision);
  res.json({ data });
});

announcementsRouter.post('/announcements/:id/cancel-schedule', ...manageAuth, async (req, res) => {
  const body = cancelScheduleSchema.parse(req.body ?? {});
  const data = await cancelAnnouncementSchedule(await actorFrom(req), idParam(req), body.expected_revision);
  res.json({ data });
});

announcementsRouter.post('/announcements/:id/publish', ...publishAuth, async (req, res) => {
  const body = publishAnnouncementSchema.parse(req.body ?? {});
  const data = await publishAnnouncement(await actorFrom(req), idParam(req), {
    source: 'api',
    idempotencyKey: body.idempotency_key,
  });
  res.json({ data });
});

announcementsRouter.post('/announcements/:id/withdraw', ...publishAuth, async (req, res) => {
  const body = withdrawAnnouncementSchema.parse(req.body ?? {});
  const data = await withdrawAnnouncement(await actorFrom(req), idParam(req), body.reason);
  res.json({ data });
});

announcementsRouter.post('/announcements/:id/correct', ...manageAuth, async (req, res) => {
  const body = correctAnnouncementSchema.parse(req.body ?? {});
  const data = await correctAnnouncement(await actorFrom(req), idParam(req), body);
  res.status(201).json({ data });
});

announcementsRouter.post('/announcements/:id/archive', ...manageAuth, async (req, res) => {
  const data = await archiveAnnouncement(await actorFrom(req), idParam(req));
  res.json({ data });
});
