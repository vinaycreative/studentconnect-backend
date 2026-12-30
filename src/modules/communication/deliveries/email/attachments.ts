import { adminDb } from '../../../../config/db.js';
import { AppError } from '../../../../middleware/error.middleware.js';
import { ACADEMIC_FILE_BUCKET, getAvailableAcademicFileSummary } from '../../../academic/files/academic-files.service.js';
import { ALLOWED_ATTACHMENT_MIME_TYPES, MAX_ATTACHMENT_SIZE_BYTES } from '../../announcements/contracts.js';

export const RESEND_MAX_ATTACHMENT_BYTES = 40 * 1024 * 1024;
const allowedMimeTypes = new Set<string>(ALLOWED_ATTACHMENT_MIME_TYPES);

export type ResendAttachment = {
  filename: string;
  content: string;
  content_type: string;
};

/** Loads only private, available files referenced by this institute's durable request. */
export async function loadAuthorizedResendAttachments(input: {
  instituteId: string;
  requestId: string;
  attachmentRefs: unknown;
}): Promise<ResendAttachment[]> {
  if (!Array.isArray(input.attachmentRefs)) return [];
  if (input.attachmentRefs.length > 10) throw new AppError(422, 'REQUEST_NOT_ELIGIBLE', 'Email attachment list is invalid');

  const { data: request, error: requestError } = await adminDb().from('communication_requests')
    .select('id,status,attachments').eq('institute_id', input.instituteId).eq('id', input.requestId).maybeSingle();
  if (requestError || !request || request.status === 'cancelled') {
    throw new AppError(422, 'REQUEST_NOT_ELIGIBLE', 'Email attachment request is unavailable');
  }
  const storedRefs = Array.isArray(request.attachments) ? request.attachments : [];
  const attachments: ResendAttachment[] = [];
  let encodedBytes = 0;
  for (const entry of input.attachmentRefs) {
    if (!entry || typeof entry !== 'object' || !('file_id' in entry) || typeof entry.file_id !== 'string') {
      throw new AppError(422, 'REQUEST_NOT_ELIGIBLE', 'Email attachment reference is invalid');
    }
    const stored = storedRefs.find((reference) => reference && typeof reference === 'object'
      && 'file_id' in reference && reference.file_id === entry.file_id);
    if (!stored || typeof stored !== 'object' || !('original_filename' in stored)
      || !('mime_type' in stored) || !('size_bytes' in stored)) {
      throw new AppError(422, 'REQUEST_NOT_ELIGIBLE', 'Email attachment is no longer authorized');
    }
    const file = await getAvailableAcademicFileSummary(input.instituteId, entry.file_id);
    if (!file || file.original_filename !== stored.original_filename || file.mime_type !== stored.mime_type
      || file.size_bytes !== stored.size_bytes || file.size_bytes <= 0 || file.size_bytes > MAX_ATTACHMENT_SIZE_BYTES
      || !allowedMimeTypes.has(file.mime_type)) {
      throw new AppError(422, 'REQUEST_NOT_ELIGIBLE', 'Email attachment is unavailable or changed');
    }
    const { data, error } = await adminDb().storage.from(ACADEMIC_FILE_BUCKET).download(file.storage_key);
    if (error || !data) throw new AppError(422, 'REQUEST_NOT_ELIGIBLE', 'Email attachment content is unavailable');
    const bytes = Buffer.from(await data.arrayBuffer());
    const base64 = bytes.toString('base64');
    encodedBytes += Buffer.byteLength(base64, 'utf8');
    if (bytes.length !== file.size_bytes || encodedBytes > RESEND_MAX_ATTACHMENT_BYTES) {
      throw new AppError(422, 'REQUEST_NOT_ELIGIBLE', 'Email attachment payload exceeds the supported size');
    }
    attachments.push({
      filename: file.original_filename.replace(/[\r\n\0/\\]+/g, '_').slice(0, 255) || 'attachment',
      content: base64,
      content_type: file.mime_type,
    });
  }
  return attachments;
}
