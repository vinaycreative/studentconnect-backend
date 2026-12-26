import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Json } from '../../../types/supabase.js';
import type { Channel, Recipient } from '../settings/policy.js';
import {
  resolveAudience,
  validateTargetsAuthorization,
  type AudienceActor,
} from './audience.service.js';
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  MAX_ATTACHMENT_SIZE_BYTES,
  deduplicateTargets,
  type AnnouncementAttachment,
  type AnnouncementStatus,
  type AnnouncementTargetInput,
  type correctAnnouncementSchema,
  type createAnnouncementSchema,
  type listAnnouncementsQuerySchema,
  type updateAnnouncementSchema,
} from './contracts.js';

const dbError = () => new AppError(500, 'ANNOUNCEMENT_DATABASE_ERROR', 'Unable to access announcements');
const conflict = (code = 'VERSION_CONFLICT', message = 'Announcement changed. Reload and retry.') =>
  new AppError(409, code, message);
const notFound = () => new AppError(404, 'NOT_FOUND', 'Announcement not found');

const announcementColumns =
  'id,institute_id,title,content,attachments,priority,channels,recipient_categories,status,revision,publication_revision,scheduled_at,published_at,expires_at,withdrawn_at,withdrawn_by,withdrawal_reason,archived_at,archived_by,corrected_from_announcement_id,published_by,created_by,updated_by,created_at,updated_at' as const;
const targetColumns = 'id,audience_type,branch_id,course_id,batch_id,student_id,member_id,created_at' as const;
const requestColumns =
  'id,status,recipient_count,student_count,member_count,guardian_count,eligible_in_app_count,suppressed_count,published_at,created_at' as const;

const allowedMimeSet = new Set<string>(ALLOWED_ATTACHMENT_MIME_TYPES);

/** Validates attachment references against existing shared_files without exposing storage keys. */
export async function validateAndNormalizeAttachments(
  instituteId: string,
  refs: Array<{ file_id: string }>,
): Promise<AnnouncementAttachment[]> {
  if (refs.length === 0) return [];
  const fileIds = refs.map((ref) => ref.file_id);
  const { data, error } = await adminDb()
    .from('shared_files')
    .select('id,institute_id,original_filename,mime_type,size_bytes,status,deleted_at,uploaded_by_member_id')
    .eq('institute_id', instituteId)
    .in('id', fileIds);
  if (error) throw dbError();
  const byId = new Map((data ?? []).map((row) => [row.id, row]));
  const normalized: AnnouncementAttachment[] = [];
  for (const id of fileIds) {
    const file = byId.get(id);
    if (!file || file.status !== 'available' || file.deleted_at !== null || !file.uploaded_by_member_id) {
      throw new AppError(400, 'INVALID_ATTACHMENT', 'Attachment file is missing, unavailable, or unauthorized');
    }
    if (!allowedMimeSet.has(file.mime_type)) {
      throw new AppError(400, 'INVALID_ATTACHMENT_TYPE', 'Attachment MIME type is not supported');
    }
    if (file.size_bytes > MAX_ATTACHMENT_SIZE_BYTES) {
      throw new AppError(400, 'ATTACHMENT_TOO_LARGE', 'Attachment exceeds maximum allowed size');
    }
    normalized.push({
      file_id: file.id,
      original_filename: file.original_filename,
      mime_type: file.mime_type,
      size_bytes: file.size_bytes,
    });
  }
  return normalized;
}

async function replaceTargets(instituteId: string, announcementId: string, targets: AnnouncementTargetInput[]) {
  const db = adminDb();
  const { error: deleteError } = await db
    .from('institute_announcement_targets')
    .delete()
    .eq('institute_id', instituteId)
    .eq('announcement_id', announcementId);
  if (deleteError) throw dbError();
  if (targets.length === 0) return;
  const { error: insertError } = await db.from('institute_announcement_targets').insert(
    targets.map((target) => ({
      institute_id: instituteId,
      announcement_id: announcementId,
      audience_type: target.audience_type,
      branch_id: target.branch_id ?? null,
      course_id: target.course_id ?? null,
      batch_id: target.batch_id ?? null,
      student_id: target.student_id ?? null,
      member_id: target.member_id ?? null,
    })),
  );
  if (insertError) throw dbError();
}

function asChannels(value: unknown): Channel[] {
  return Array.isArray(value) ? (value as Channel[]) : ['in_app'];
}

function asRecipients(value: unknown): Recipient[] {
  return Array.isArray(value) ? (value as Recipient[]) : ['student', 'member'];
}

function asTargetInputs(rows: Array<{
  audience_type: string;
  branch_id: string | null;
  course_id: string | null;
  batch_id: string | null;
  student_id: string | null;
  member_id: string | null;
}>): AnnouncementTargetInput[] {
  return rows.map((row) => ({
    audience_type: row.audience_type as AnnouncementTargetInput['audience_type'],
    branch_id: row.branch_id,
    course_id: row.course_id,
    batch_id: row.batch_id,
    student_id: row.student_id,
    member_id: row.member_id,
  }));
}

async function getAnnouncementRow(instituteId: string, announcementId: string) {
  const { data, error } = await adminDb()
    .from('institute_announcements')
    .select(announcementColumns)
    .eq('institute_id', instituteId)
    .eq('id', announcementId)
    .maybeSingle();
  if (error) throw dbError();
  return data;
}

export async function getAnnouncementById(instituteId: string, announcementId: string) {
  const row = await getAnnouncementRow(instituteId, announcementId);
  if (!row) throw notFound();
  const db = adminDb();
  const [targetsRes, requestRes] = await Promise.all([
    db.from('institute_announcement_targets').select(targetColumns)
      .eq('institute_id', instituteId).eq('announcement_id', announcementId).order('created_at', { ascending: true }),
    db.from('communication_requests').select(requestColumns)
      .eq('institute_id', instituteId).eq('announcement_id', announcementId).maybeSingle(),
  ]);
  if (targetsRes.error || requestRes.error) throw dbError();
  return {
    ...row,
    targets: targetsRes.data ?? [],
    publication_request: requestRes.data ?? null,
  };
}

export async function listAnnouncements(
  instituteId: string,
  filters: z.infer<typeof listAnnouncementsQuerySchema>,
) {
  const db = adminDb();
  let query = db
    .from('institute_announcements')
    .select(announcementColumns, { count: 'exact' })
    .eq('institute_id', instituteId);

  if (filters.status) {
    query = query.eq('status', filters.status);
  } else if (filters.include_archived !== 'true') {
    query = query.neq('status', 'archived');
  }
  if (filters.priority) query = query.eq('priority', filters.priority);
  if (filters.from) query = query.gte('created_at', filters.from);
  if (filters.to) query = query.lte('created_at', filters.to);

  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(filters.offset, filters.offset + filters.limit - 1);
  if (error) throw dbError();

  const ids = (data ?? []).map((row) => row.id);
  const targetsByAnnouncement = new Map<string, Array<{ audience_type: string }>>();
  if (ids.length > 0) {
    const { data: targets, error: targetErr } = await db
      .from('institute_announcement_targets')
      .select('announcement_id,audience_type')
      .eq('institute_id', instituteId)
      .in('announcement_id', ids);
    if (targetErr) throw dbError();
    for (const row of targets ?? []) {
      const list = targetsByAnnouncement.get(row.announcement_id) ?? [];
      list.push({ audience_type: row.audience_type });
      targetsByAnnouncement.set(row.announcement_id, list);
    }
  }

  const announcements = (data ?? []).map((row) => {
    const targets = targetsByAnnouncement.get(row.id) ?? [];
    return {
      ...row,
      target_summary: {
        count: targets.length,
        audience_types: [...new Set(targets.map((t) => t.audience_type))],
      },
    };
  });

  return {
    announcements,
    pagination: {
      limit: filters.limit,
      offset: filters.offset,
      total: count ?? 0,
      has_more: filters.offset + announcements.length < (count ?? 0),
    },
  };
}

export async function createAnnouncementDraft(
  actor: AudienceActor,
  input: z.infer<typeof createAnnouncementSchema>,
  correctedFromAnnouncementId?: string,
) {
  const targets = await validateTargetsAuthorization(actor, input.targets);
  const attachments = await validateAndNormalizeAttachments(actor.instituteId, input.attachments);
  if (input.expires_at && new Date(input.expires_at).getTime() <= Date.now()) {
    throw new AppError(400, 'INVALID_EXPIRY', 'Expiration timestamp must be in the future');
  }
  const { data, error } = await adminDb()
    .from('institute_announcements')
    .insert({
      institute_id: actor.instituteId,
      title: input.title,
      content: input.content,
      priority: input.priority,
      channels: input.channels,
      recipient_categories: input.recipient_categories,
      attachments: attachments as unknown as NonNullable<Json>,
      expires_at: input.expires_at ?? null,
      corrected_from_announcement_id: correctedFromAnnouncementId ?? null,
      status: 'draft',
      revision: 1,
      created_by: actor.memberId,
      updated_by: actor.memberId,
    })
    .select(announcementColumns)
    .single();
  if (error || !data) throw dbError();

  if (targets.length > 0) {
    try {
      await replaceTargets(actor.instituteId, data.id, targets);
    } catch (err) {
      await adminDb().from('institute_announcements').delete().eq('institute_id', actor.instituteId).eq('id', data.id);
      throw err;
    }
  }
  return getAnnouncementById(actor.instituteId, data.id);
}

export async function updateAnnouncementDraft(
  actor: AudienceActor,
  announcementId: string,
  input: z.infer<typeof updateAnnouncementSchema>,
) {
  const current = await getAnnouncementRow(actor.instituteId, announcementId);
  if (!current) throw notFound();
  if (!['draft', 'scheduled'].includes(current.status) || current.published_at !== null) {
    throw conflict('PUBLISHED_ANNOUNCEMENT_IMMUTABLE', 'Only draft or scheduled announcements can be modified');
  }
  if (current.revision !== input.expected_revision) {
    throw conflict('VERSION_CONFLICT', 'Announcement was modified by another request. Reload and retry.');
  }

  const nextExpires = input.expires_at !== undefined ? input.expires_at : current.expires_at;
  if (nextExpires) {
    const compareAt = current.scheduled_at ? new Date(current.scheduled_at).getTime() : new Date(current.created_at).getTime();
    if (new Date(nextExpires).getTime() <= compareAt) {
      throw new AppError(400, 'INVALID_EXPIRY', 'Expiration timestamp must follow the scheduled or creation time');
    }
  }

  const validatedTargets = input.targets !== undefined ? await validateTargetsAuthorization(actor, input.targets) : undefined;
  const validatedAttachments = input.attachments !== undefined
    ? await validateAndNormalizeAttachments(actor.instituteId, input.attachments)
    : undefined;

  const patch: {
    updated_by: string;
    revision: number;
    title?: string;
    content?: string;
    priority?: string;
    channels?: NonNullable<Json>;
    recipient_categories?: NonNullable<Json>;
    attachments?: NonNullable<Json>;
    expires_at?: string | null;
  } = {
    updated_by: actor.memberId,
    revision: current.revision + 1,
  };
  if (input.title !== undefined) patch.title = input.title;
  if (input.content !== undefined) patch.content = input.content;
  if (input.priority !== undefined) patch.priority = input.priority;
  if (input.channels !== undefined) patch.channels = input.channels;
  if (input.recipient_categories !== undefined) patch.recipient_categories = input.recipient_categories;
  if (validatedAttachments !== undefined) patch.attachments = validatedAttachments as unknown as NonNullable<Json>;
  if (input.expires_at !== undefined) patch.expires_at = input.expires_at;

  const { data: updated, error } = await adminDb()
    .from('institute_announcements')
    .update(patch)
    .eq('institute_id', actor.instituteId)
    .eq('id', announcementId)
    .eq('revision', input.expected_revision)
    .in('status', ['draft', 'scheduled'])
    .select('id')
    .maybeSingle();
  if (error) {
    if (error.code === '23514') throw conflict('PUBLISHED_ANNOUNCEMENT_IMMUTABLE', 'Announcement cannot be modified in its current state');
    throw dbError();
  }
  if (!updated) throw conflict('VERSION_CONFLICT', 'Announcement was modified by another request. Reload and retry.');

  if (validatedTargets !== undefined) {
    await replaceTargets(actor.instituteId, announcementId, validatedTargets);
  }
  return getAnnouncementById(actor.instituteId, announcementId);
}

export async function deleteAnnouncementDraft(instituteId: string, announcementId: string) {
  const current = await getAnnouncementRow(instituteId, announcementId);
  if (!current) throw notFound();
  if (current.status !== 'draft' || current.published_at !== null) {
    throw conflict('ANNOUNCEMENT_DELETE_FORBIDDEN', 'Only draft announcements can be deleted');
  }
  const { error } = await adminDb()
    .from('institute_announcements')
    .delete()
    .eq('institute_id', instituteId)
    .eq('id', announcementId)
    .eq('status', 'draft');
  if (error) {
    if (error.code === '23514') throw conflict('ANNOUNCEMENT_DELETE_FORBIDDEN', 'Only draft announcements can be deleted');
    throw dbError();
  }
  return { id: announcementId, deleted: true };
}

export async function scheduleAnnouncement(
  actor: AudienceActor,
  announcementId: string,
  scheduledAtIso: string,
  expectedRevision?: number,
) {
  const current = await getAnnouncementRow(actor.instituteId, announcementId);
  if (!current) throw notFound();
  if (!['draft', 'scheduled'].includes(current.status) || current.published_at !== null) {
    throw conflict('INVALID_LIFECYCLE_STATE', 'Only draft or scheduled announcements can be scheduled');
  }
  if (expectedRevision !== undefined && current.revision !== expectedRevision) {
    throw conflict('VERSION_CONFLICT', 'Announcement was modified by another request. Reload and retry.');
  }
  const scheduledTime = new Date(scheduledAtIso).getTime();
  if (scheduledTime <= Date.now()) {
    throw new AppError(400, 'INVALID_SCHEDULE', 'Scheduled publication time must be in the future');
  }
  if (current.expires_at && new Date(current.expires_at).getTime() <= scheduledTime) {
    throw new AppError(400, 'INVALID_EXPIRY', 'Expiration timestamp must follow scheduled publication time');
  }

  // Revalidate current target authorization without resolving final recipients yet.
  const { data: targets, error: targetErr } = await adminDb()
    .from('institute_announcement_targets')
    .select(targetColumns)
    .eq('institute_id', actor.instituteId)
    .eq('announcement_id', announcementId);
  if (targetErr) throw dbError();
  if (!targets || targets.length === 0) {
    throw new AppError(400, 'TARGETS_REQUIRED', 'Configure at least one audience target before scheduling');
  }
  await validateTargetsAuthorization(actor, asTargetInputs(targets));

  let query = adminDb()
    .from('institute_announcements')
    .update({
      status: 'scheduled',
      scheduled_at: scheduledAtIso,
      updated_by: actor.memberId,
      revision: current.revision + 1,
    })
    .eq('institute_id', actor.instituteId)
    .eq('id', announcementId)
    .in('status', ['draft', 'scheduled']);
  if (expectedRevision !== undefined) query = query.eq('revision', expectedRevision);
  const { data: updated, error } = await query.select('id').maybeSingle();
  if (error) throw dbError();
  if (!updated) throw conflict('VERSION_CONFLICT', 'Announcement changed. Reload and retry.');

  const detail = await getAnnouncementById(actor.instituteId, announcementId);
  const { data: institute } = await adminDb().from('institutes').select('timezone').eq('id', actor.instituteId).maybeSingle();
  return {
    ...detail,
    timezone: institute?.timezone ?? 'Asia/Kolkata',
    execution_status: 'scheduled' as const,
  };
}

export async function cancelAnnouncementSchedule(
  actor: AudienceActor,
  announcementId: string,
  expectedRevision?: number,
) {
  const current = await getAnnouncementRow(actor.instituteId, announcementId);
  if (!current) throw notFound();
  if (current.status !== 'scheduled') {
    throw conflict('INVALID_LIFECYCLE_STATE', 'Only scheduled announcements can have their schedule cancelled');
  }
  if (expectedRevision !== undefined && current.revision !== expectedRevision) {
    throw conflict('VERSION_CONFLICT', 'Announcement was modified by another request. Reload and retry.');
  }
  let query = adminDb()
    .from('institute_announcements')
    .update({
      status: 'draft',
      scheduled_at: null,
      updated_by: actor.memberId,
      revision: current.revision + 1,
    })
    .eq('institute_id', actor.instituteId)
    .eq('id', announcementId)
    .eq('status', 'scheduled');
  if (expectedRevision !== undefined) query = query.eq('revision', expectedRevision);
  const { data: updated, error } = await query.select('id').maybeSingle();
  if (error) throw dbError();
  if (!updated) throw conflict('VERSION_CONFLICT', 'Announcement changed. Reload and retry.');
  return getAnnouncementById(actor.instituteId, announcementId);
}

/**
 * Publishes an announcement immediately and atomically snapshots recipients + enqueues
 * the transactional outbox event. Reusable by future COM-BE-10 scheduled execution.
 */
export async function publishAnnouncement(
  actor: AudienceActor,
  announcementId: string,
  options: { source?: 'api' | 'system'; idempotencyKey?: string; now?: Date } = {},
) {
  const current = await getAnnouncementRow(actor.instituteId, announcementId);
  if (!current) throw notFound();

  if (current.status === 'published') {
    const detail = await getAnnouncementById(actor.instituteId, announcementId);
    return { already_published: true, announcement: detail };
  }
  if (!['draft', 'scheduled'].includes(current.status)) {
    throw conflict('INVALID_LIFECYCLE_STATE', 'Only draft or scheduled announcements can be published');
  }
  const now = options.now ?? new Date();
  if (current.expires_at && new Date(current.expires_at).getTime() <= now.getTime()) {
    throw new AppError(400, 'ANNOUNCEMENT_EXPIRED', 'Cannot publish an announcement whose expiration time has passed');
  }

  // Revalidate attachments and target authorization right before publication.
  const currentAttachments = Array.isArray(current.attachments)
    ? (current.attachments as Array<{ file_id: string }>).map((item) => ({ file_id: item.file_id }))
    : [];
  await validateAndNormalizeAttachments(actor.instituteId, currentAttachments);

  const { data: targetRows, error: targetErr } = await adminDb()
    .from('institute_announcement_targets')
    .select(targetColumns)
    .eq('institute_id', actor.instituteId)
    .eq('announcement_id', announcementId);
  if (targetErr) throw dbError();
  if (!targetRows || targetRows.length === 0) {
    throw new AppError(400, 'TARGETS_REQUIRED', 'At least one audience target is required to publish');
  }

  const resolved = await resolveAudience({
    actor,
    targets: asTargetInputs(targetRows),
    recipientCategories: asRecipients(current.recipient_categories),
    channels: asChannels(current.channels),
    now,
  });
  if (resolved.recipients.length === 0) {
    throw new AppError(400, 'EMPTY_AUDIENCE', 'Resolved audience has no eligible recipients');
  }

  const { data, error } = await adminDb().rpc('service_publish_announcement', {
    p_institute_id: actor.instituteId,
    p_announcement_id: announcementId,
    p_actor_member_id: actor.memberId,
    p_recipients: resolved.recipients as unknown as Json,
    p_counts: resolved.summary as unknown as Json,
    p_source: options.source ?? 'api',
    p_idempotency_key: options.idempotencyKey ?? undefined,
  });
  if (error) {
    if (error.code === '42501') throw new AppError(403, 'PERMISSION_DENIED', 'Publication access denied');
    if (error.code === 'P0002') throw notFound();
    if (error.code === '23514') {
      const msg = error.message || '';
      if (msg.includes('EMPTY_AUDIENCE')) throw new AppError(400, 'EMPTY_AUDIENCE', 'Resolved audience has no eligible recipients');
      if (msg.includes('TARGETS_REQUIRED')) throw new AppError(400, 'TARGETS_REQUIRED', 'At least one audience target is required');
      if (msg.includes('ANNOUNCEMENT_EXPIRED')) throw new AppError(400, 'ANNOUNCEMENT_EXPIRED', 'Announcement has expired');
      throw conflict('INVALID_LIFECYCLE_STATE', 'Announcement cannot be published in its current state');
    }
    if (error.code === '23505') throw conflict('IDEMPOTENCY_CONFLICT', 'Idempotency key already used for another announcement');
    throw dbError();
  }

  const result = z.object({ already_published: z.boolean() }).parse(data);
  const detail = await getAnnouncementById(actor.instituteId, announcementId);
  const externalSelected = asChannels(current.channels).some((c) => c !== 'in_app');
  return {
    already_published: result.already_published,
    announcement: detail,
    audience_summary: resolved.summary,
    external_delivery_status: externalSelected ? 'not_enabled' : 'none',
  };
}

export async function withdrawAnnouncement(
  actor: AudienceActor,
  announcementId: string,
  reason?: string,
) {
  const current = await getAnnouncementRow(actor.instituteId, announcementId);
  if (!current) throw notFound();
  if (current.status === 'withdrawn') {
    return getAnnouncementById(actor.instituteId, announcementId);
  }
  if (current.status !== 'published') {
    throw conflict('INVALID_LIFECYCLE_STATE', 'Only published announcements can be withdrawn');
  }
  const { data: updated, error } = await adminDb()
    .from('institute_announcements')
    .update({
      status: 'withdrawn',
      withdrawn_at: new Date().toISOString(),
      withdrawn_by: actor.memberId,
      withdrawal_reason: reason ?? null,
      updated_by: actor.memberId,
      revision: current.revision + 1,
    })
    .eq('institute_id', actor.instituteId)
    .eq('id', announcementId)
    .eq('status', 'published')
    .select('id')
    .maybeSingle();
  if (error) throw dbError();
  if (!updated) throw conflict('INVALID_LIFECYCLE_STATE', 'Announcement state changed concurrently. Reload and retry.');
  return getAnnouncementById(actor.instituteId, announcementId);
}

export async function correctAnnouncement(
  actor: AudienceActor,
  announcementId: string,
  overrides: z.infer<typeof correctAnnouncementSchema>,
) {
  const original = await getAnnouncementById(actor.instituteId, announcementId);
  if (!['published', 'withdrawn'].includes(original.status)) {
    throw conflict('INVALID_LIFECYCLE_STATE', 'Only published or withdrawn announcements can be corrected');
  }
  const originalAttachments = Array.isArray(original.attachments)
    ? (original.attachments as Array<{ file_id: string }>).map((item) => ({ file_id: item.file_id }))
    : [];
  const nextTargets = overrides.targets !== undefined
    ? deduplicateTargets(overrides.targets)
    : asTargetInputs(original.targets);
  const nextExpires = overrides.expires_at !== undefined ? overrides.expires_at : original.expires_at;
  const effectiveExpires = nextExpires && new Date(nextExpires).getTime() > Date.now() ? nextExpires : null;

  return createAnnouncementDraft(actor, {
    title: overrides.title ?? original.title,
    content: overrides.content ?? original.content,
    priority: (overrides.priority ?? original.priority) as 'normal' | 'important',
    channels: overrides.channels ?? asChannels(original.channels),
    recipient_categories: overrides.recipient_categories ?? asRecipients(original.recipient_categories),
    attachments: overrides.attachments ?? originalAttachments,
    targets: nextTargets,
    expires_at: effectiveExpires,
  }, original.id);
}

export async function archiveAnnouncement(
  actor: AudienceActor,
  announcementId: string,
) {
  const current = await getAnnouncementRow(actor.instituteId, announcementId);
  if (!current) throw notFound();
  if (current.status === 'archived') {
    return getAnnouncementById(actor.instituteId, announcementId);
  }
  const allowedFrom: AnnouncementStatus[] = ['draft', 'scheduled', 'published', 'withdrawn'];
  if (!allowedFrom.includes(current.status as AnnouncementStatus)) {
    throw conflict('INVALID_LIFECYCLE_STATE', 'Announcement cannot be archived in its current state');
  }
  const { data: updated, error } = await adminDb()
    .from('institute_announcements')
    .update({
      status: 'archived',
      archived_at: new Date().toISOString(),
      archived_by: actor.memberId,
      updated_by: actor.memberId,
      revision: current.revision + 1,
    })
    .eq('institute_id', actor.instituteId)
    .eq('id', announcementId)
    .eq('status', current.status)
    .select('id')
    .maybeSingle();
  if (error) throw dbError();
  if (!updated) throw conflict('INVALID_LIFECYCLE_STATE', 'Announcement state changed concurrently. Reload and retry.');
  return getAnnouncementById(actor.instituteId, announcementId);
}

/**
 * Reusable recipient-side announcement visibility queries (for COM-BE-24 Student Portal
 * and CRM announcement inbox integration). Enforces current active membership, published
 * status, non-expiration and publication-time audience snapshot membership.
 * Optional notification preferences do NOT remove access to visible announcements.
 */
async function listVisibleAnnouncementsForRecipient(
  instituteId: string,
  kind: 'student' | 'member',
  recipientId: string,
  options: { limit?: number; offset?: number; now?: Date } = {},
) {
  const db = adminDb();
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const offset = Math.max(options.offset ?? 0, 0);
  const nowIso = (options.now ?? new Date()).toISOString();

  // Revalidate current active recipient identity in the institute.
  const activeCheck = kind === 'student'
    ? await db.from('students').select('id').eq('institute_id', instituteId).eq('id', recipientId).eq('status', 'active').maybeSingle()
    : await db.from('institute_members').select('id').eq('institute_id', instituteId).eq('id', recipientId).eq('status', 'active').maybeSingle();
  if (activeCheck.error) throw dbError();
  if (!activeCheck.data) return { announcements: [], pagination: { limit, offset, total: 0, has_more: false } };

  const column = kind === 'student' ? 'student_id' : 'member_id';
  const { data: snapshots, error: snapErr } = await db
    .from('communication_request_recipients')
    .select('request_id')
    .eq('institute_id', instituteId)
    .eq('recipient_type', kind)
    .eq(column, recipientId);
  if (snapErr) throw dbError();
  const requestIds = [...new Set((snapshots ?? []).map((row) => row.request_id))];
  if (requestIds.length === 0) return { announcements: [], pagination: { limit, offset, total: 0, has_more: false } };

  const { data: requests, error: reqErr } = await db
    .from('communication_requests')
    .select('announcement_id')
    .eq('institute_id', instituteId)
    .in('id', requestIds)
    .not('announcement_id', 'is', null);
  if (reqErr) throw dbError();
  const announcementIds = [...new Set((requests ?? []).map((row) => row.announcement_id).filter((id): id is string => Boolean(id)))];
  if (announcementIds.length === 0) return { announcements: [], pagination: { limit, offset, total: 0, has_more: false } };

  const { data, error, count } = await db
    .from('institute_announcements')
    .select('id,institute_id,title,content,attachments,priority,published_at,expires_at,publication_revision,corrected_from_announcement_id', { count: 'exact' })
    .eq('institute_id', instituteId)
    .in('id', announcementIds)
    .eq('status', 'published')
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order('published_at', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw dbError();

  return {
    announcements: data ?? [],
    pagination: {
      limit,
      offset,
      total: count ?? 0,
      has_more: offset + (data?.length ?? 0) < (count ?? 0),
    },
  };
}

export async function listVisibleAnnouncementsForStudent(
  instituteId: string,
  studentId: string,
  options: { limit?: number; offset?: number; now?: Date } = {},
) {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const offset = Math.min(Math.max(options.offset ?? 0, 0), 1_000_000);
  const { data, error } = await adminDb().rpc('service_list_student_visible_announcements', {
    p_institute_id: instituteId,
    p_student_id: studentId,
    p_now: (options.now ?? new Date()).toISOString(),
    p_limit: limit,
    p_offset: offset,
  });
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) throw dbError();
  const result = data as { announcements?: unknown; pagination?: { total?: unknown } };
  if (!Array.isArray(result.announcements) || typeof result.pagination?.total !== 'number') throw dbError();
  return {
    announcements: result.announcements as Array<{
      id: string; institute_id: string; title: string; content: string; attachments: unknown; priority: string;
      published_at: string; expires_at: string | null; publication_revision: number; corrected_from_announcement_id: string | null;
    }>,
    pagination: { limit, offset, total: result.pagination.total, has_more: offset + result.announcements.length < result.pagination.total },
  };
}

export const listVisibleAnnouncementsForMember = (
  instituteId: string,
  memberId: string,
  options?: { limit?: number; offset?: number; now?: Date },
) => listVisibleAnnouncementsForRecipient(instituteId, 'member', memberId, options);

/** Retrieve one published announcement only when the current student remains in its publication snapshot. */
export async function getVisibleAnnouncementForStudent(
  instituteId: string,
  studentId: string,
  announcementId: string,
  now = new Date(),
) {
  const db = adminDb();
  const { data: active, error: activeError } = await db.from('students').select('id')
    .eq('institute_id', instituteId).eq('id', studentId).eq('status', 'active').maybeSingle();
  if (activeError) throw dbError();
  if (!active) return null;
  const { data: request, error: requestError } = await db.from('communication_requests').select('id')
    .eq('institute_id', instituteId).eq('announcement_id', announcementId).maybeSingle();
  if (requestError) throw dbError();
  if (!request) return null;
  const { data: snapshot, error: snapshotError } = await db.from('communication_request_recipients').select('id')
    .eq('institute_id', instituteId).eq('request_id', request.id).eq('recipient_type', 'student')
    .eq('student_id', studentId).maybeSingle();
  if (snapshotError) throw dbError();
  if (!snapshot) return null;
  const { data, error } = await db.from('institute_announcements')
    .select('id,institute_id,title,content,attachments,priority,published_at,expires_at,publication_revision,corrected_from_announcement_id')
    .eq('institute_id', instituteId).eq('id', announcementId).eq('status', 'published')
    .or(`expires_at.is.null,expires_at.gt.${now.toISOString()}`).maybeSingle();
  if (error) throw dbError();
  return data;
}

/** Validates whether a student/member recipient is authorized to access an announcement attachment. */
export async function canAccessAnnouncementAttachment(
  instituteId: string,
  announcementId: string,
  fileId: string,
  viewer: { kind: 'student' | 'member'; id: string; now?: Date },
): Promise<boolean> {
  const db = adminDb();
  const nowIso = (viewer.now ?? new Date()).toISOString();
  const activeCheck = viewer.kind === 'student'
    ? await db.from('students').select('id').eq('institute_id', instituteId).eq('id', viewer.id).eq('status', 'active').maybeSingle()
    : await db.from('institute_members').select('id').eq('institute_id', instituteId).eq('id', viewer.id).eq('status', 'active').maybeSingle();
  if (activeCheck.error || !activeCheck.data) return false;

  const { data: ann, error: annErr } = await db
    .from('institute_announcements')
    .select('id,status,expires_at,attachments')
    .eq('institute_id', instituteId)
    .eq('id', announcementId)
    .eq('status', 'published')
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .maybeSingle();
  if (annErr || !ann) return false;
  const attached = Array.isArray(ann.attachments)
    && ann.attachments.some((item) => typeof item === 'object' && item !== null && (item as { file_id?: unknown }).file_id === fileId);
  if (!attached) return false;

  const { data: req, error: reqErr } = await db
    .from('communication_requests')
    .select('id')
    .eq('institute_id', instituteId)
    .eq('announcement_id', announcementId)
    .maybeSingle();
  if (reqErr || !req) return false;

  const column = viewer.kind === 'student' ? 'student_id' : 'member_id';
  const { data: snap, error: snapErr } = await db
    .from('communication_request_recipients')
    .select('id')
    .eq('institute_id', instituteId)
    .eq('request_id', req.id)
    .eq('recipient_type', viewer.kind)
    .eq(column, viewer.id)
    .maybeSingle();
  return !snapErr && Boolean(snap);
}
