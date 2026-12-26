import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { contacts } from '../settings/consent.service.js';
import { policyRestriction, quietUntil } from '../settings/eligibility.service.js';
import type { Channel, Recipient } from '../settings/policy.js';
import { loadSettings, readPreferences } from '../settings/settings.service.js';
import { deduplicateTargets, type AnnouncementTargetInput } from './contracts.js';

export type AudienceActor = {
  instituteId: string;
  memberId: string;
  isOwner: boolean;
  branchAccessType: 'all' | 'selected';
  accessibleBranchIds: string[];
};

export type ResolvedSnapshotRecipient = {
  recipient_type: Recipient;
  student_id: string | null;
  member_id: string | null;
  guardian_slot: number | null;
  destination_hash: string | null;
  in_app_eligible: boolean;
  eligibility_status: 'eligible' | 'deferred' | 'suppressed' | 'invalid';
  eligibility_reason: string;
  channel_summary: Record<string, { status: string; reason: string; next_eligible_at?: string }>;
};

export type AudienceResolutionSummary = {
  recipient_count: number;
  student_count: number;
  member_count: number;
  guardian_count: number;
  eligible_count: number;
  eligible_in_app_count: number;
  suppressed_count: number;
  invalid_count: number;
  channel_summary: Record<string, { eligible: number; deferred: number; suppressed: number; invalid: number }>;
  exclusion_reasons: Record<string, number>;
};

export type AudienceResolutionResult = {
  recipients: ResolvedSnapshotRecipient[];
  summary: AudienceResolutionSummary;
  semantics: 'union';
};

const dbError = () => new AppError(500, 'AUDIENCE_DATABASE_ERROR', 'Unable to resolve audience');
const localDateForTimezone = (date: Date, timezone: string): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
};

const hasAllBranches = (actor: AudienceActor) => actor.isOwner || actor.branchAccessType === 'all';
const canAccessBranch = (actor: AudienceActor, branchId: string) =>
  hasAllBranches(actor) || actor.accessibleBranchIds.includes(branchId);

/** Validates institute ownership, active status and actor branch scope for every audience target. */
export async function validateTargetsAuthorization(
  actor: AudienceActor,
  rawTargets: AnnouncementTargetInput[],
): Promise<AnnouncementTargetInput[]> {
  const targets = deduplicateTargets(rawTargets);
  if (targets.length === 0) return [];
  const db = adminDb();
  const branchSet = new Set(actor.accessibleBranchIds);

  for (const target of targets) {
    if (target.audience_type === 'all_students' || target.audience_type === 'all_staff' || target.audience_type === 'all_members') {
      if (!hasAllBranches(actor)) {
        throw new AppError(403, 'INSTITUTE_WIDE_TARGET_FORBIDDEN', 'Institute-wide targeting requires full branch access');
      }
      continue;
    }

    if (target.audience_type === 'branch_students' || target.audience_type === 'branch_staff') {
      const branchId = target.branch_id!;
      if (!canAccessBranch(actor, branchId)) {
        throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unauthorized branch target');
      }
      const { data: branch, error } = await db.from('institute_branches')
        .select('id,status').eq('institute_id', actor.instituteId).eq('id', branchId).maybeSingle();
      if (error) throw dbError();
      if (!branch || branch.status !== 'active') {
        throw new AppError(400, 'INVALID_TARGET', 'Target branch is unavailable');
      }
      continue;
    }

    if (target.audience_type === 'course') {
      const courseId = target.course_id!;
      const { data: course, error } = await db.from('academic_courses')
        .select('id,status').eq('institute_id', actor.instituteId).eq('id', courseId).maybeSingle();
      if (error) throw dbError();
      if (!course || course.status !== 'active') {
        throw new AppError(400, 'INVALID_TARGET', 'Target course is unavailable');
      }
      if (!hasAllBranches(actor)) {
        const { data: links, error: linkErr } = await db.from('academic_course_branches')
          .select('branch_id').eq('institute_id', actor.instituteId).eq('course_id', courseId);
        if (linkErr) throw dbError();
        if (!(links ?? []).some((link) => branchSet.has(link.branch_id))) {
          throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unauthorized course target');
        }
      }
      continue;
    }

    if (target.audience_type === 'batch') {
      const batchId = target.batch_id!;
      const { data: batch, error } = await db.from('academic_batches')
        .select('id,branch_id,status').eq('institute_id', actor.instituteId).eq('id', batchId).maybeSingle();
      if (error) throw dbError();
      if (!batch || !['upcoming', 'active'].includes(batch.status)) {
        throw new AppError(400, 'INVALID_TARGET', 'Target batch is unavailable');
      }
      if (!canAccessBranch(actor, batch.branch_id)) {
        throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unauthorized batch target');
      }
      continue;
    }

    if (target.audience_type === 'student') {
      const studentId = target.student_id!;
      const { data: student, error } = await db.from('students')
        .select('id,status').eq('institute_id', actor.instituteId).eq('id', studentId).maybeSingle();
      if (error) throw dbError();
      if (!student || student.status !== 'active') {
        throw new AppError(400, 'INVALID_TARGET', 'Target student is unavailable');
      }
      if (!hasAllBranches(actor)) {
        const { data: enrollments, error: enErr } = await db.from('student_enrollments')
          .select('branch_id').eq('institute_id', actor.instituteId).eq('student_id', studentId)
          .in('status', ['active', 'on_hold']);
        if (enErr) throw dbError();
        if (!(enrollments ?? []).some((row) => branchSet.has(row.branch_id))) {
          throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unauthorized student target');
        }
      }
      continue;
    }

    if (target.audience_type === 'member') {
      const memberId = target.member_id!;
      const { data: member, error } = await db.from('institute_members')
        .select('id,status').eq('institute_id', actor.instituteId).eq('id', memberId).maybeSingle();
      if (error) throw dbError();
      if (!member || member.status !== 'active') {
        throw new AppError(400, 'INVALID_TARGET', 'Target member is unavailable');
      }
      if (!hasAllBranches(actor)) {
        const { data: memberBranches, error: mbErr } = await db.from('institute_member_branches')
          .select('branch_id').eq('institute_id', actor.instituteId).eq('member_id', memberId);
        if (mbErr) throw dbError();
        if (!(memberBranches ?? []).some((row) => branchSet.has(row.branch_id))) {
          throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unauthorized member target');
        }
      }
    }
  }

  return targets;
}

type StudentRow = {
  id: string;
  status: string;
  auth_id: string | null;
  email: string | null;
  phone: string | null;
  guardian_details: unknown;
  notification_preferences: unknown;
};

type MemberRow = {
  id: string;
  status: string;
  auth_id: string | null;
  email: string | null;
  phone: string | null;
  notification_preferences: unknown;
};

function chunk<T>(items: T[], size = 200): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

async function fetchStudentsByIds(instituteId: string, ids: string[]): Promise<StudentRow[]> {
  if (ids.length === 0) return [];
  const db = adminDb();
  const rows: StudentRow[] = [];
  for (const part of chunk(ids)) {
    const { data, error } = await db.from('students')
      .select('id,status,auth_id,email,phone,guardian_details,notification_preferences')
      .eq('institute_id', instituteId).eq('status', 'active').in('id', part);
    if (error) throw dbError();
    rows.push(...(data ?? []));
  }
  return rows;
}

async function fetchMembersByIds(instituteId: string, ids: string[]): Promise<MemberRow[]> {
  if (ids.length === 0) return [];
  const db = adminDb();
  const rows: MemberRow[] = [];
  for (const part of chunk(ids)) {
    const { data, error } = await db.from('institute_members')
      .select('id,status,auth_id,email,phone,notification_preferences')
      .eq('institute_id', instituteId).eq('status', 'active').in('id', part);
    if (error) throw dbError();
    rows.push(...(data ?? []));
  }
  return rows;
}

async function latestConsentMap(
  instituteId: string,
  subjectKind: 'student' | 'member',
  ids: string[],
  externalChannels: Exclude<Channel, 'in_app'>[],
): Promise<Map<string, { action: string; guardian_key: string | null }>> {
  const map = new Map<string, { action: string; guardian_key: string | null }>();
  if (ids.length === 0 || externalChannels.length === 0) return map;
  const db = adminDb();
  const column = subjectKind === 'member' ? 'member_id' : 'student_id';
  for (const part of chunk(ids)) {
    const { data, error } = await db.from('communication_consent_events')
      .select('student_id,member_id,subject_type,channel,destination_hash,action,guardian_key,effective_at,id')
      .eq('institute_id', instituteId)
      .eq('category', 'announcement')
      .in('channel', externalChannels)
      .in(column, part)
      .order('effective_at', { ascending: false })
      .order('id', { ascending: false });
    if (error) throw dbError();
    for (const row of data ?? []) {
      const subjectId = subjectKind === 'member' ? row.member_id : row.student_id;
      const key = `${subjectId}:${row.subject_type}:${row.channel}:${row.destination_hash}`;
      if (!map.has(key)) {
        map.set(key, { action: row.action, guardian_key: row.guardian_key });
      }
    }
  }
  return map;
}

function recordChannel(
  summary: AudienceResolutionSummary['channel_summary'],
  channelName: Channel,
  status: 'eligible' | 'deferred' | 'suppressed' | 'invalid',
) {
  summary[channelName] ??= { eligible: 0, deferred: 0, suppressed: 0, invalid: 0 };
  summary[channelName][status] += 1;
}

function recordReason(reasons: Record<string, number>, reason: string) {
  reasons[reason] = (reasons[reason] ?? 0) + 1;
}

/**
 * Reusable union-semantics audience resolver shared by audience preview, announcement
 * publication, and future COM-BE-09 individual/bulk communication flows.
 * Does not persist anything, send messages, or reserve credits.
 */
export async function resolveAudience(input: {
  actor: AudienceActor;
  targets: AnnouncementTargetInput[];
  recipientCategories: Recipient[];
  channels: Channel[];
  now?: Date;
}): Promise<AudienceResolutionResult> {
  const now = input.now ?? new Date();
  const targets = await validateTargetsAuthorization(input.actor, input.targets);
  const settings = await loadSettings(input.actor.instituteId);
  if (!settings || settings.status !== 'active') {
    throw new AppError(403, 'INSTITUTE_UNAVAILABLE', 'Active institute required');
  }
  const db = adminDb();
  const instituteId = input.actor.instituteId;
  const includeStudents = input.recipientCategories.includes('student');
  const includeMembers = input.recipientCategories.includes('member');
  const externalChannels = input.channels.filter((c): c is Exclude<Channel, 'in_app'> => c !== 'in_app');
  const includeGuardians = input.recipientCategories.includes('guardian') && externalChannels.length > 0;
  const today = localDateForTimezone(now, settings.timezone);

  const studentIds = new Set<string>();
  const memberIds = new Set<string>();
  const branchRestriction = hasAllBranches(input.actor) ? null : new Set(input.actor.accessibleBranchIds);

  // Union semantics across all targets.
  for (const target of targets) {
    if (target.audience_type === 'all_students' || target.audience_type === 'all_members') {
      if (includeStudents || includeGuardians) {
        const { data, error } = await db.from('students').select('id').eq('institute_id', instituteId).eq('status', 'active');
        if (error) throw dbError();
        for (const row of data ?? []) studentIds.add(row.id);
      }
    }
    if (target.audience_type === 'all_staff' || target.audience_type === 'all_members') {
      if (includeMembers) {
        const { data, error } = await db.from('institute_members').select('id').eq('institute_id', instituteId).eq('status', 'active');
        if (error) throw dbError();
        for (const row of data ?? []) memberIds.add(row.id);
      }
    }
    if (target.audience_type === 'branch_students' && (includeStudents || includeGuardians)) {
      const { data, error } = await db.from('student_enrollments')
        .select('student_id').eq('institute_id', instituteId).eq('branch_id', target.branch_id!)
        .in('status', ['active', 'on_hold']);
      if (error) throw dbError();
      for (const row of data ?? []) studentIds.add(row.student_id);
    }
    if (target.audience_type === 'branch_staff' && includeMembers) {
      const [allBranch, scoped] = await Promise.all([
        db.from('institute_members').select('id').eq('institute_id', instituteId)
          .eq('status', 'active').eq('branch_access_type', 'all'),
        db.from('institute_member_branches').select('member_id')
          .eq('institute_id', instituteId).eq('branch_id', target.branch_id!),
      ]);
      if (allBranch.error || scoped.error) throw dbError();
      for (const row of allBranch.data ?? []) memberIds.add(row.id);
      for (const row of scoped.data ?? []) memberIds.add(row.member_id);
    }
    if (target.audience_type === 'course' && (includeStudents || includeGuardians)) {
      let query = db.from('student_enrollments')
        .select('student_id,branch_id').eq('institute_id', instituteId).eq('course_id', target.course_id!)
        .in('status', ['active', 'on_hold']);
      if (branchRestriction) query = query.in('branch_id', [...branchRestriction]);
      const { data, error } = await query;
      if (error) throw dbError();
      for (const row of data ?? []) studentIds.add(row.student_id);
    }
    if (target.audience_type === 'batch' && (includeStudents || includeGuardians)) {
      const { data: assignments, error } = await db.from('student_batch_assignments')
        .select('enrollment_id,start_date,end_date')
        .eq('institute_id', instituteId).eq('batch_id', target.batch_id!)
        .lte('start_date', today)
        .or(`end_date.is.null,end_date.gte.${today}`);
      if (error) throw dbError();
      const enrollmentIds = [...new Set((assignments ?? []).map((row) => row.enrollment_id))];
      for (const part of chunk(enrollmentIds)) {
        const { data: enrollments, error: enErr } = await db.from('student_enrollments')
          .select('student_id').eq('institute_id', instituteId).in('id', part).in('status', ['active', 'on_hold']);
        if (enErr) throw dbError();
        for (const row of enrollments ?? []) studentIds.add(row.student_id);
      }
    }
    if (target.audience_type === 'student' && (includeStudents || includeGuardians)) {
      studentIds.add(target.student_id!);
    }
    if (target.audience_type === 'member' && includeMembers) {
      memberIds.add(target.member_id!);
    }
  }

  const [students, members] = await Promise.all([
    fetchStudentsByIds(instituteId, [...studentIds]),
    fetchMembersByIds(instituteId, [...memberIds]),
  ]);

  const [studentConsents, memberConsents] = await Promise.all([
    latestConsentMap(instituteId, 'student', students.map((s) => s.id), externalChannels),
    latestConsentMap(instituteId, 'member', members.map((m) => m.id), externalChannels),
  ]);

  const summary: AudienceResolutionSummary = {
    recipient_count: 0,
    student_count: 0,
    member_count: 0,
    guardian_count: 0,
    eligible_count: 0,
    eligible_in_app_count: 0,
    suppressed_count: 0,
    invalid_count: 0,
    channel_summary: {},
    exclusion_reasons: {},
  };
  const recipients: ResolvedSnapshotRecipient[] = [];

  const evaluateChannel = (
    kind: Recipient,
    subjectId: string,
    profile: StudentRow | MemberRow,
    via: Channel,
    consents: Map<string, { action: string; guardian_key: string | null }>,
    targetContact?: { hash: string; key?: string; primary?: boolean },
  ): { status: 'eligible' | 'deferred' | 'suppressed' | 'invalid'; reason: string; next_eligible_at?: string } => {
    const prefs = readPreferences(profile.notification_preferences);
    if (via === 'in_app' && !profile.auth_id) {
      return { status: 'invalid', reason: 'RECIPIENT_UNAVAILABLE' };
    }
    const restricted = policyRestriction({
      institute_id: instituteId,
      recipient_id: subjectId,
      recipient_type: kind,
      channel: via,
      purpose: { category: 'announcement' },
    }, settings.policy, prefs);
    if (restricted) return { status: 'suppressed', reason: restricted };

    if (via === 'in_app') {
      const next = quietUntil(now, settings.timezone, settings.policy.quiet_hours);
      return next
        ? { status: 'deferred', reason: 'QUIET_HOURS', next_eligible_at: next }
        : { status: 'eligible', reason: 'ELIGIBLE' };
    }

    const contact = targetContact ?? contacts(
      { instituteId, id: subjectId, kind: kind === 'member' ? 'member' : 'student' },
      profile,
      via,
    ).find((item) => item.kind === kind);
    if (!contact) return { status: 'invalid', reason: 'CONTACT_UNAVAILABLE' };

    const decision = consents.get(`${subjectId}:${kind}:${via}:${contact.hash}`);
    if (!decision || (decision.action === 'consent' && decision.guardian_key !== (contact.key ?? null))) {
      return { status: 'suppressed', reason: 'CONSENT_MISSING' };
    }
    if (decision.action === 'opt_out') return { status: 'suppressed', reason: 'OPTED_OUT' };
    if (decision.action === 'revoke') return { status: 'suppressed', reason: 'CONSENT_REVOKED' };
    // External delivery is not enabled in COM-BE-05; fail closed.
    return { status: 'suppressed', reason: 'EXTERNAL_POLICY_PENDING' };
  };

  if (includeStudents) {
    for (const student of students) {
      const channelResults: ResolvedSnapshotRecipient['channel_summary'] = {};
      for (const via of input.channels) {
        const result = evaluateChannel('student', student.id, student, via, studentConsents);
        channelResults[via] = result;
        recordChannel(summary.channel_summary, via, result.status);
      }
      const inAppResult = channelResults.in_app;
      // Optional quiet hours defer dispatch timing, not eligibility for in-app notification creation.
      const inAppEligible = Boolean(inAppResult && (inAppResult.status === 'eligible' || inAppResult.status === 'deferred'));
      const primaryOutcome = inAppResult
        ?? Object.values(channelResults)[0]
        ?? { status: 'suppressed', reason: 'NO_CHANNEL' };
      const status = primaryOutcome.status as ResolvedSnapshotRecipient['eligibility_status'];
      if (status === 'eligible' || status === 'deferred') summary.eligible_count += 1;
      else if (status === 'invalid') summary.invalid_count += 1;
      else summary.suppressed_count += 1;
      if (inAppEligible) summary.eligible_in_app_count += 1;
      if (!inAppEligible && primaryOutcome.reason !== 'ELIGIBLE') recordReason(summary.exclusion_reasons, primaryOutcome.reason);

      summary.student_count += 1;
      recipients.push({
        recipient_type: 'student',
        student_id: student.id,
        member_id: null,
        guardian_slot: null,
        destination_hash: null,
        in_app_eligible: inAppEligible,
        eligibility_status: status,
        eligibility_reason: primaryOutcome.reason,
        channel_summary: channelResults,
      });
    }
  }

  if (includeMembers) {
    for (const member of members) {
      const channelResults: ResolvedSnapshotRecipient['channel_summary'] = {};
      for (const via of input.channels) {
        const result = evaluateChannel('member', member.id, member, via, memberConsents);
        channelResults[via] = result;
        recordChannel(summary.channel_summary, via, result.status);
      }
      const inAppResult = channelResults.in_app;
      const inAppEligible = Boolean(inAppResult && (inAppResult.status === 'eligible' || inAppResult.status === 'deferred'));
      const primaryOutcome = inAppResult
        ?? Object.values(channelResults)[0]
        ?? { status: 'suppressed', reason: 'NO_CHANNEL' };
      const status = primaryOutcome.status as ResolvedSnapshotRecipient['eligibility_status'];
      if (status === 'eligible' || status === 'deferred') summary.eligible_count += 1;
      else if (status === 'invalid') summary.invalid_count += 1;
      else summary.suppressed_count += 1;
      if (inAppEligible) summary.eligible_in_app_count += 1;
      if (!inAppEligible && primaryOutcome.reason !== 'ELIGIBLE') recordReason(summary.exclusion_reasons, primaryOutcome.reason);

      summary.member_count += 1;
      recipients.push({
        recipient_type: 'member',
        student_id: null,
        member_id: member.id,
        guardian_slot: null,
        destination_hash: null,
        in_app_eligible: inAppEligible,
        eligibility_status: status,
        eligibility_reason: primaryOutcome.reason,
        channel_summary: channelResults,
      });
    }
  }

  // Guardian targeting is evaluated strictly for external channels via existing guardian_details;
  // guardians never receive independent in-app notifications.
  if (includeGuardians) {
    const seenGuardian = new Set<string>();
    for (const student of students) {
      for (const via of externalChannels) {
        const guardianContacts = contacts({ instituteId, id: student.id, kind: 'student' }, student, via)
          .filter((item) => item.kind === 'guardian' && item.slot !== undefined);
        for (const item of guardianContacts) {
          const dedupKey = `${student.id}:${item.hash}`;
          if (seenGuardian.has(dedupKey)) continue;
          seenGuardian.add(dedupKey);
          const result = evaluateChannel('guardian', student.id, student, via, studentConsents, item);
          recordChannel(summary.channel_summary, via, result.status);
          recordReason(summary.exclusion_reasons, result.reason);
          if (result.status === 'invalid') summary.invalid_count += 1;
          else if (result.status === 'eligible' || result.status === 'deferred') summary.eligible_count += 1;
          else summary.suppressed_count += 1;
          summary.guardian_count += 1;
          recipients.push({
            recipient_type: 'guardian',
            student_id: student.id,
            member_id: null,
            guardian_slot: item.slot!,
            destination_hash: item.hash,
            in_app_eligible: false,
            eligibility_status: result.status,
            eligibility_reason: result.reason,
            channel_summary: { [via]: result },
          });
        }
      }
    }
  }

  summary.recipient_count = recipients.length;
  return { recipients, summary, semantics: 'union' };
}
