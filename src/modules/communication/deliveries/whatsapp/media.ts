import { adminDb } from '../../../../config/db.js';
import { AppError } from '../../../../middleware/error.middleware.js';
import { ACADEMIC_FILE_BUCKET, getAvailableAcademicFileSummary, signAvailableFile } from '../../../academic/files/academic-files.service.js';

const ALLOWED_WHATSAPP_MEDIA = new Set([
  'image/jpeg', 'image/png', 'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
]);
const META_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const COMMUNICATION_MEDIA_MAX_BYTES = 10 * 1024 * 1024;

export type AuthorizedWhatsAppMedia = {
  fileId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  bytes: Uint8Array;
};

async function authorizeCommunicationAttachment(input: { instituteId: string; requestId: string; fileId: string }) {
  const { data: request, error } = await adminDb().from('communication_requests')
    .select('id,status,attachments')
    .eq('institute_id', input.instituteId)
    .eq('id', input.requestId)
    .maybeSingle();
  if (error) throw new AppError(500, 'COMMUNICATION_MEDIA_ACCESS_FAILED', 'Unable to authorize communication media');
  const attached = Array.isArray(request?.attachments) && request.attachments.some((entry) =>
    entry && typeof entry === 'object' && 'file_id' in entry && entry.file_id === input.fileId);
  if (!request || request.status === 'cancelled' || !attached) {
    throw new AppError(404, 'COMMUNICATION_MEDIA_NOT_FOUND', 'Communication media was not found in this request');
  }
  const file = await getAvailableAcademicFileSummary(input.instituteId, input.fileId);
  if (!file || !ALLOWED_WHATSAPP_MEDIA.has(file.mime_type) || file.size_bytes <= 0 || file.size_bytes > COMMUNICATION_MEDIA_MAX_BYTES) {
    throw new AppError(422, 'WHATSAPP_MEDIA_UNAVAILABLE', 'File type or size is not supported for WhatsApp');
  }
  return file;
}

/** Reads only an available private file attached to the same institute's active communication request. */
export async function readAuthorizedWhatsAppMedia(input: { instituteId: string; requestId: string; fileId: string }): Promise<AuthorizedWhatsAppMedia> {
  const file = await authorizeCommunicationAttachment(input);
  if (file.mime_type.startsWith('image/') && file.size_bytes > META_IMAGE_MAX_BYTES) {
    throw new AppError(422, 'WHATSAPP_MEDIA_TOO_LARGE', 'Meta WhatsApp image headers must be no larger than 5 MiB');
  }
  const { data, error } = await adminDb().storage.from(ACADEMIC_FILE_BUCKET).download(file.storage_key);
  if (error || !data) throw new AppError(404, 'COMMUNICATION_MEDIA_NOT_FOUND', 'Communication media object is unavailable');
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (bytes.byteLength !== file.size_bytes || bytes.byteLength > COMMUNICATION_MEDIA_MAX_BYTES) {
    throw new AppError(422, 'WHATSAPP_MEDIA_UNAVAILABLE', 'Stored WhatsApp media does not match its verified size');
  }
  return { fileId: file.id, filename: file.original_filename, mimeType: file.mime_type, sizeBytes: file.size_bytes, bytes };
}

/** Issues a brief private URL only after checking that the file belongs to this communication request. */
export async function signAuthorizedWhatsAppMedia(input: { instituteId: string; requestId: string; fileId: string }) {
  const file = await authorizeCommunicationAttachment(input);
  const signed = await signAvailableFile(input.instituteId, input.fileId);
  return { url: signed.url, expiresInSeconds: signed.expires_in_seconds, mimeType: file.mime_type, filename: file.original_filename };
}
