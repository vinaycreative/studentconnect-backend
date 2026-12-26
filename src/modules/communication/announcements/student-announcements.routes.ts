import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentAuth } from '../../../middleware/student-auth.middleware.js';
import { requireStudentInstituteContext } from '../../../middleware/student-institute-context.middleware.js';
import { getStudentAnnouncement, listStudentAnnouncements, signStudentAnnouncementAttachment } from './student-announcements.service.js';

const uuid = z.uuid();
const listQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

export const studentAnnouncementsRouter = Router();
studentAnnouncementsRouter.use(requireStudentAuth);

studentAnnouncementsRouter.get('/institutes/:instituteId/announcements', requireStudentInstituteContext, async (req, res) => {
  const { instituteId, studentId } = req.studentInstituteContext!;
  const { limit, offset } = listQuery.parse(req.query);
  res.json({ data: await listStudentAnnouncements(instituteId, studentId, limit, offset) });
});

studentAnnouncementsRouter.get('/institutes/:instituteId/announcements/:announcementId', requireStudentInstituteContext, async (req, res) => {
  const { instituteId, studentId } = req.studentInstituteContext!;
  const announcementId = uuid.parse(req.params.announcementId);
  res.json({ data: { announcement: await getStudentAnnouncement(instituteId, studentId, announcementId) } });
});

studentAnnouncementsRouter.get('/institutes/:instituteId/announcements/:announcementId/attachments/:fileId', requireStudentInstituteContext, async (req, res) => {
  const { instituteId, studentId } = req.studentInstituteContext!;
  const announcementId = uuid.parse(req.params.announcementId);
  const fileId = uuid.parse(req.params.fileId);
  try {
    res.json({ data: await signStudentAnnouncementAttachment(instituteId, studentId, announcementId, fileId) });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(500, 'ANNOUNCEMENT_ATTACHMENT_FAILED', 'Unable to access announcement attachment');
  }
});
