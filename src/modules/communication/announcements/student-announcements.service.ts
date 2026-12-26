import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { ACADEMIC_FILE_BUCKET } from '../../academic/files/academic-files.service.js';
import { WEBSITE_MEDIA_BUCKET } from '../../websites/website-assets.service.js';
import { canAccessAnnouncementAttachment, getVisibleAnnouncementForStudent, listVisibleAnnouncementsForStudent } from './announcements.service.js';

const dbError = () => new AppError(500, 'STUDENT_ANNOUNCEMENTS_FAILED', 'Unable to load student announcements');
const buckets = [ACADEMIC_FILE_BUCKET, WEBSITE_MEDIA_BUCKET] as const;
type AttachmentRef = { file_id: string; original_filename?: string; mime_type?: string; size_bytes?: number };

function attachmentIds(attachments: unknown) {
  if (!Array.isArray(attachments)) return [];
  return [...new Set(attachments.flatMap((item) => item && typeof item === 'object' && typeof (item as AttachmentRef).file_id === 'string' ? [(item as AttachmentRef).file_id] : []))];
}

async function safeAttachmentMetadata(instituteId: string, ids: string[]) {
  if (!ids.length) return new Map<string, { file_id: string; original_filename: string; mime_type: string; size_bytes: number }>();
  const { data, error } = await adminDb().from('shared_files')
    .select('id,original_filename,mime_type,size_bytes,status,visibility,deleted_at')
    .eq('institute_id', instituteId).in('id', ids).eq('status', 'available').is('deleted_at', null);
  if (error) throw dbError();
  return new Map((data ?? []).filter((file) => file.visibility === 'private').map((file) => [file.id, {
    file_id: file.id, original_filename: file.original_filename, mime_type: file.mime_type, size_bytes: file.size_bytes,
  }]));
}

function projectAttachments(attachments: unknown, files: Map<string, { file_id: string; original_filename: string; mime_type: string; size_bytes: number }>) {
  return attachmentIds(attachments).flatMap((fileId) => {
    const file = files.get(fileId);
    return file ? [file] : [];
  });
}

export async function listStudentAnnouncements(instituteId: string, studentId: string, limit: number, offset: number) {
  const result = await listVisibleAnnouncementsForStudent(instituteId, studentId, { limit, offset });
  const files = await safeAttachmentMetadata(instituteId, result.announcements.flatMap((row) => attachmentIds(row.attachments)));
  const announcements = await Promise.all(result.announcements.map(async (row) => ({
    id: row.id,
    title: row.title,
    content: row.content,
    priority: row.priority,
    published_at: row.published_at,
    expires_at: row.expires_at,
    corrected_from_announcement_id: row.corrected_from_announcement_id,
    attachments: projectAttachments(row.attachments, files),
  })));
  return { announcements, pagination: result.pagination };
}

export async function getStudentAnnouncement(instituteId: string, studentId: string, announcementId: string) {
  const row = await getVisibleAnnouncementForStudent(instituteId, studentId, announcementId);
  if (!row) throw new AppError(404, 'ANNOUNCEMENT_NOT_FOUND', 'Announcement is not available');
  const files = await safeAttachmentMetadata(instituteId, attachmentIds(row.attachments));
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    priority: row.priority,
    published_at: row.published_at,
    expires_at: row.expires_at,
    corrected_from_announcement_id: row.corrected_from_announcement_id,
    publication_revision: row.publication_revision,
    attachments: projectAttachments(row.attachments, files),
  };
}

export async function signStudentAnnouncementAttachment(instituteId: string, studentId: string, announcementId: string, fileId: string) {
  const allowed = await canAccessAnnouncementAttachment(instituteId, announcementId, fileId, { kind: 'student', id: studentId });
  if (!allowed) throw new AppError(404, 'ANNOUNCEMENT_ATTACHMENT_NOT_FOUND', 'Announcement attachment is not available');
  const db = adminDb();
  const { data: file, error } = await db.from('shared_files')
    .select('id,storage_provider,storage_key,original_filename,mime_type,size_bytes,status,visibility,deleted_at')
    .eq('institute_id', instituteId).eq('id', fileId).maybeSingle();
  if (error) throw dbError();
  if (!file || file.storage_provider !== 'supabase-storage' || file.status !== 'available' || file.visibility !== 'private' || file.deleted_at) {
    throw new AppError(404, 'ANNOUNCEMENT_ATTACHMENT_NOT_FOUND', 'Announcement attachment is not available');
  }
  const matches: Array<(typeof buckets)[number]> = [];
  for (const bucketName of buckets) {
    const { data: object, error: objectError } = await db.storage.from(bucketName).info(file.storage_key);
    if (!objectError && object && Number(object.size) === file.size_bytes && object.contentType === file.mime_type) matches.push(bucketName);
  }
  if (matches.length !== 1) throw new AppError(404, 'ANNOUNCEMENT_ATTACHMENT_NOT_FOUND', 'Announcement attachment is unavailable');
  const { data: signed, error: signError } = await db.storage.from(matches[0]!).createSignedUrl(file.storage_key, 60, { download: file.original_filename });
  if (signError || !signed?.signedUrl) throw new AppError(404, 'ANNOUNCEMENT_ATTACHMENT_NOT_FOUND', 'Announcement attachment is unavailable');
  return { url: signed.signedUrl, expires_in_seconds: 60 };
}
