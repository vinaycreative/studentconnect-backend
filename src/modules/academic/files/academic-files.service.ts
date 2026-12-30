import { createHash, randomUUID } from 'node:crypto';
import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';

export const ACADEMIC_FILE_BUCKET = 'academic-private-files';
export const ACADEMIC_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const ACADEMIC_FILE_SIGNED_URL_SECONDS = 60;
const provider = 'supabase-storage';
const allowed = new Set([
  'application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'text/csv', 'application/zip',
]);

export function validateAcademicFile(bytes: Buffer, mimeType: string) {
  if (!allowed.has(mimeType)) throw new AppError(415, 'FILE_TYPE_NOT_ALLOWED', 'This academic file type is not supported');
  if (!bytes.length || bytes.length > ACADEMIC_FILE_MAX_BYTES) throw new AppError(413, 'FILE_SIZE_INVALID', 'Academic files must be between 1 byte and 20 MiB');
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  const zip = starts(0x50, 0x4b, 0x03, 0x04) || starts(0x50, 0x4b, 0x05, 0x06) || starts(0x50, 0x4b, 0x07, 0x08);
  const signatures: Record<string, boolean> = {
    'application/pdf': starts(0x25, 0x50, 0x44, 0x46),
    'application/msword': starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1),
    'application/vnd.ms-excel': starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1),
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': zip,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': zip,
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': zip,
    'application/zip': zip,
    'image/png': starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    'image/jpeg': starts(0xff, 0xd8, 0xff),
    'image/webp': bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
  };
  const signatureCheck = signatures[mimeType];
  if (signatureCheck === false) throw new AppError(415, 'FILE_CONTENT_TYPE_MISMATCH', 'File contents do not match the declared type');
  if (mimeType === 'text/plain' || mimeType === 'text/csv') {
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new AppError(415, 'FILE_CONTENT_TYPE_MISMATCH', 'File contents do not match the declared type'); }
    if ([...text].some((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code < 32 && ![9, 10, 13].includes(code);
    })) throw new AppError(415, 'FILE_CONTENT_TYPE_MISMATCH', 'File contents do not match the declared type');
  }
}

export async function uploadAcademicFile(input: { instituteId: string; memberId?: string; studentId?: string; filename: string; mimeType: string; bytes: Buffer }) {
  if (Boolean(input.memberId) === Boolean(input.studentId)) throw new AppError(400, 'FILE_UPLOADER_REQUIRED', 'Exactly one file uploader identity is required');
  validateAcademicFile(input.bytes, input.mimeType);
  const fileId = randomUUID();
  const objectKey = `${input.instituteId}/${fileId}`;
  const db = adminDb();
  const { error: insertError } = await db.from('shared_files').insert({
    id: fileId, institute_id: input.instituteId, storage_provider: provider, storage_key: objectKey,
    original_filename: input.filename, mime_type: input.mimeType, size_bytes: input.bytes.length,
    checksum: createHash('sha256').update(input.bytes).digest('hex'), visibility: 'private', status: 'pending',
    uploaded_by_member_id: input.memberId ?? null,
    uploaded_by_student_id: input.studentId ?? null,
  });
  if (insertError) {
    const msg = insertError.message ?? '';
    if (msg.includes('ENTITLEMENT_LIMIT_EXCEEDED')) {
      throw new AppError(403, 'ENTITLEMENT_LIMIT_EXCEEDED', 'File storage quota reached for this institute');
    }
    if (msg.includes('ENTITLEMENT_DISABLED')) {
      throw new AppError(403, 'ENTITLEMENT_DISABLED', 'Your active subscription does not include storage.bytes.limit');
    }
    if (msg.includes('SUBSCRIPTION_REQUIRED')) {
      throw new AppError(403, 'SUBSCRIPTION_REQUIRED', 'An active subscription is required to upload files');
    }
    throw new AppError(500, 'ACADEMIC_FILE_UPLOAD_FAILED', 'Unable to create academic file metadata');
  }
  const storage = db.storage.from(ACADEMIC_FILE_BUCKET);
  const { error: uploadError } = await storage.upload(objectKey, input.bytes, { contentType: input.mimeType, upsert: false });
  if (uploadError) {
    await storage.remove([objectKey]);
    await db.from('shared_files').update({ status: 'failed' }).eq('id', fileId).eq('institute_id', input.instituteId);
    throw new AppError(502, 'ACADEMIC_FILE_UPLOAD_FAILED', 'Unable to store academic file');
  }
  const { data, error: verifyError } = await storage.download(objectKey);
  const verified = data ? Buffer.from(await data.arrayBuffer()) : null;
  if (verifyError || !verified || verified.length !== input.bytes.length || createHash('sha256').update(verified).digest('hex') !== createHash('sha256').update(input.bytes).digest('hex')) {
    await storage.remove([objectKey]);
    await db.from('shared_files').update({ status: 'failed' }).eq('id', fileId).eq('institute_id', input.instituteId);
    throw new AppError(502, 'ACADEMIC_FILE_UPLOAD_FAILED', 'Stored academic file could not be verified');
  }
  const { data: ready, error: readyError } = await db.from('shared_files').update({ status: 'available' }).eq('id', fileId).eq('institute_id', input.instituteId).eq('status', 'pending').select('id').maybeSingle();
  if (readyError || !ready) {
    await storage.remove([objectKey]);
    await db.from('shared_files').update({ status: 'failed' }).eq('id', fileId).eq('institute_id', input.instituteId);
    throw new AppError(500, 'ACADEMIC_FILE_UPLOAD_FAILED', 'Unable to finalize academic file metadata');
  }
  return { id: fileId, institute_id: input.instituteId, original_filename: input.filename, mime_type: input.mimeType, size_bytes: input.bytes.length, checksum: createHash('sha256').update(input.bytes).digest('hex'), status: 'available' as const };
}

export async function signAcademicFileForInstitute(input: { token: string; instituteId: string; fileId: string; parentType: 'material' | 'assignment' | 'submission'; parentId: string }) {
  const db = userDb(input.token);
  let authorized = false;
  if (input.parentType === 'material') {
    const { data, error } = await db.from('academic_materials').select('id').eq('institute_id', input.instituteId).eq('id', input.parentId).eq('file_id', input.fileId).maybeSingle();
    if (error) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access'); authorized = Boolean(data);
  } else if (input.parentType === 'assignment') {
    const { data, error } = await db.from('academic_assignments').select('id,attachments').eq('institute_id', input.instituteId).eq('id', input.parentId).maybeSingle();
    if (error) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access'); authorized = Boolean(data && attachmentReferences(data.attachments, input.fileId));
  } else {
    const { data, error } = await db.from('academic_student_assignment_submissions').select('id,attachments').eq('institute_id', input.instituteId).eq('id', input.parentId).maybeSingle();
    if (error) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to authorize academic file access'); authorized = Boolean(data && attachmentReferences(data.attachments, input.fileId));
  }
  if (!authorized) throw new AppError(404, 'ACADEMIC_FILE_NOT_FOUND', 'Academic file was not found in the authorized record');
  return signAvailableFile(input.instituteId, input.fileId);
}

function attachmentReferences(value: unknown, fileId: string) {
  return Array.isArray(value) && value.some((item) => item && typeof item === 'object' && 'file_id' in item && item.file_id === fileId);
}
function anyRecordReferences(rows: unknown, fileId: string) {
  return Array.isArray(rows) && rows.some((row) => row && typeof row === 'object' && 'attachments' in row && attachmentReferences(row.attachments, fileId));
}

export async function signAvailableFile(instituteId: string, fileId: string) {
  const file = await getAvailableAcademicFileSummary(instituteId, fileId);
  if (!file) throw new AppError(404, 'ACADEMIC_FILE_NOT_FOUND', 'Academic file is unavailable');
  const db = adminDb();
  const storage = db.storage.from(ACADEMIC_FILE_BUCKET);
  const { data, error: signError } = await storage.createSignedUrl(file.storage_key, ACADEMIC_FILE_SIGNED_URL_SECONDS, { download: file.original_filename });
  if (signError || !data?.signedUrl) throw new AppError(404, 'ACADEMIC_FILE_NOT_FOUND', 'Academic file storage object is unavailable');
  return { url: data.signedUrl, expires_in_seconds: ACADEMIC_FILE_SIGNED_URL_SECONDS };
}

export async function getAvailableAcademicFileSummary(instituteId: string, fileId: string) {
  const db = adminDb();
  const { data: file, error } = await db.from('shared_files').select('id,storage_provider,storage_key,original_filename,mime_type,size_bytes,status,visibility,deleted_at').eq('id', fileId).eq('institute_id', instituteId).maybeSingle();
  if (error) throw new AppError(500, 'ACADEMIC_FILE_ACCESS_FAILED', 'Unable to retrieve academic file');
  if (!file || file.storage_provider !== provider || file.status !== 'available' || file.visibility !== 'private' || file.deleted_at) return null;
  const { data: object, error: objectError } = await db.storage.from(ACADEMIC_FILE_BUCKET).info(file.storage_key);
  if (objectError || !object || typeof object.size !== 'number' || object.size !== file.size_bytes || object.contentType !== file.mime_type) return null;
  return { id: file.id, original_filename: file.original_filename, mime_type: file.mime_type, size_bytes: file.size_bytes, storage_key: file.storage_key };
}

/** Safe maintenance operation for uploads interrupted before metadata finalization. */
export async function cleanupUnreferencedAcademicFiles(olderThan = new Date(Date.now() - 24 * 60 * 60 * 1000), instituteId?: string) {
  const db = adminDb();
  let query = db.from('shared_files').select('id,institute_id,storage_key').eq('storage_provider', provider).in('status', ['pending', 'failed']).lt('created_at', olderThan.toISOString());
  if (instituteId) query = query.eq('institute_id', instituteId);
  const { data: candidates, error } = await query.limit(200);
  if (error) throw new AppError(500, 'ACADEMIC_FILE_CLEANUP_FAILED', 'Unable to inspect incomplete academic uploads');
  let removed = 0;
  for (const file of candidates ?? []) {
    if (!file.institute_id) continue;
    const id = file.id;
    const [material, docs, receipts, expenses, assignments, submissions] = await Promise.all([
      db.from('academic_materials').select('id').eq('institute_id', file.institute_id).eq('file_id', id).limit(1),
      db.from('student_documents').select('id').eq('institute_id', file.institute_id).eq('file_id', id).limit(1),
      db.from('student_fee_receipts').select('id').eq('institute_id', file.institute_id).eq('file_id', id).limit(1),
      db.from('institute_expenses').select('id').eq('institute_id', file.institute_id).eq('file_id', id).limit(1),
      db.from('academic_assignments').select('id,attachments').eq('institute_id', file.institute_id),
      db.from('academic_student_assignment_submissions').select('id,attachments').eq('institute_id', file.institute_id),
    ]);
    const results = [material, docs, receipts, expenses];
    if (results.some((result) => result.error || (result.data?.length ?? 0) > 0) || assignments.error || submissions.error || anyRecordReferences(assignments.data, id) || anyRecordReferences(submissions.data, id)) continue;
    const { error: storageError } = await db.storage.from(ACADEMIC_FILE_BUCKET).remove([file.storage_key]);
    if (storageError) continue;
    const { error: updateError } = await db.from('shared_files').update({ status: 'deleted', deleted_at: new Date().toISOString() }).eq('id', id).eq('institute_id', file.institute_id).in('status', ['pending', 'failed']);
    if (!updateError) removed += 1;
  }
  let studentUploadInspected = 0;
  let studentUploadRemoved = 0;
  let studentUploadsQuery = db.from('shared_files').select('id,institute_id').eq('storage_provider', provider).eq('status', 'available')
    .eq('visibility', 'private').not('uploaded_by_student_id', 'is', null).is('deleted_at', null).lt('created_at', olderThan.toISOString());
  if (instituteId) studentUploadsQuery = studentUploadsQuery.eq('institute_id', instituteId);
  const { data: studentUploads, error: studentUploadError } = await studentUploadsQuery.limit(200);
  if (studentUploadError) throw new AppError(500, 'ACADEMIC_FILE_CLEANUP_FAILED', 'Unable to inspect stale student uploads');
  for (const file of studentUploads ?? []) {
    if (!file.institute_id) continue;
    studentUploadInspected += 1;
    const { data: storageKey, error: claimError } = await db.rpc('claim_unreferenced_student_assignment_file', { p_institute_id: file.institute_id, p_file_id: file.id });
    if (claimError) continue;
    if (typeof storageKey !== 'string') continue;
    const { error: storageError } = await db.storage.from(ACADEMIC_FILE_BUCKET).remove([storageKey]);
    if (!storageError) studentUploadRemoved += 1;
    else await db.from('shared_files').update({ status: 'failed', deleted_at: null }).eq('id', file.id).eq('institute_id', file.institute_id).eq('status', 'deleted');
  }
  return { inspected: (candidates?.length ?? 0) + studentUploadInspected, removed, student_uploads_removed: studentUploadRemoved, student_uploads_inspected: studentUploadInspected };
}
