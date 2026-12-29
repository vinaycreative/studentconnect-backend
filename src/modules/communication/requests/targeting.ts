import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { AudienceActor } from '../announcements/audience.service.js';
import { contacts } from '../settings/consent.service.js';
import { policyRestriction, quietUntil } from '../settings/eligibility.service.js';
import { permits, type Category, type Channel, type Recipient } from '../settings/policy.js';
import { loadSettings, readPreferences } from '../settings/settings.service.js';
import {
  MAX_BULK_RECIPIENTS,
  deduplicateManualTargets,
  maskEmail,
  maskPhone,
  type ManualRecipientType,
  type ManualTargetInput,
} from './contracts.js';

export type ManualAudienceActor = AudienceActor & {
  canReadEnquiries: boolean;
  permissions?: string[];
};

export type ResolvedManualRecipient = {
  recipient_type: ManualRecipientType;
  student_id: string | null;
  member_id: string | null;
  guardian_slot: number | null;
  enquiry_id: string | null;
  destination_hash: string | null;
  destination_masked: string | null;
  in_app_eligible: boolean;
  eligibility_status: 'eligible' | 'deferred' | 'suppressed' | 'invalid';
  eligibility_reason: string;
  channel_summary: Record<string, { status: string; reason: string; next_eligible_at?: string }>;
  // Domain-authoritative personalization context (never client-spoofed student identity).
  variables: Record<string, string>;
};

export type ManualAudienceSummary = {
  recipient_count: number;
  student_count: number;
  member_count: number;
  guardian_count: number;
  enquiry_count: number;
  eligible_count: number;
  eligible_in_app_count: number;
  deferred_count: number;
  suppressed_count: number;
  invalid_count: number;
  channel_summary: Record<string, { eligible: number; deferred: number; suppressed: number; invalid: number }>;
  exclusion_reasons: Record<string, number>;
};

export function resolveManualExternalConsentStatus(input: {
  channel: Channel;
  action?: string;
  guardianMatchesCurrentContact: boolean;
}): { status: 'eligible' | 'suppressed'; reason: string } {
  if (!input.action || (input.action === 'consent' && !input.guardianMatchesCurrentContact)) {
    return { status: 'suppressed', reason: 'CONSENT_MISSING' };
  }
  if (input.action === 'opt_out') return { status: 'suppressed', reason: 'OPTED_OUT' };
  if (input.action === 'revoke') return { status: 'suppressed', reason: 'CONSENT_REVOKED' };
  if (input.action !== 'consent') return { status: 'suppressed', reason: 'CONSENT_MISSING' };
  if (input.channel !== 'email') return { status: 'suppressed', reason: 'EXTERNAL_POLICY_PENDING' };
  return { status: 'eligible', reason: 'PREPARATION_ELIGIBLE' };
}

type StudentRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  status: string;
  auth_id: string | null;
  email: string | null;
  phone: string | null;
  guardian_details: unknown;
  notification_preferences: unknown;
};

type MemberRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  status: string;
  auth_id: string | null;
  email: string | null;
  phone: string | null;
  notification_preferences: unknown;
};

type EnquiryRow = {
  id: string;
  student_name: string;
  guardian_name: string | null;
  email: string | null;
  phone: string | null;
  branch_id: string | null;
  status: string;
};

const dbError = () => new AppError(500, 'AUDIENCE_DATABASE_ERROR', 'Unable to resolve communication recipients');
const hasAllBranches = (actor: ManualAudienceActor) => actor.isOwner || actor.branchAccessType === 'all';
const canAccessBranch = (actor: ManualAudienceActor, branchId: string) =>
  hasAllBranches(actor) || actor.accessibleBranchIds.includes(branchId);

function chunk<T>(items: T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const fullName = (first: string | null, last: string | null) =>
  [first, last].filter(Boolean).join(' ').trim() || 'Student';

const localDateForTimezone = (date: Date, timezone: string): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  return `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}-${parts.find((p) => p.type === 'day')?.value}`;
};

/** Validates target authorization, branch access, enquiry permission, and individual/bulk cardinality. */
async function validateTargets(
  actor: ManualAudienceActor,
  rawTargets: ManualTargetInput[],
  requestType: 'individual' | 'bulk',
  recipientCategories: ManualRecipientType[],
): Promise<ManualTargetInput[]> {
  const targets = deduplicateManualTargets(rawTargets);
  const usesEnquiry = recipientCategories.includes('enquiry')
    || targets.some((t) => ['all_enquiries', 'branch_enquiries', 'enquiry'].includes(t.audience_type));
  if (usesEnquiry && !actor.canReadEnquiries) {
    throw new AppError(403, 'ENQUIRY_PERMISSION_DENIED', 'Enquiry permission required for enquiry targeting');
  }
  if (requestType === 'individual') {
    if (targets.length !== 1 || !['student', 'member', 'enquiry'].includes(targets[0]!.audience_type)) {
      throw new AppError(400, 'INVALID_INDIVIDUAL_TARGET', 'Individual communication requires exactly one student, member, or enquiry target');
    }
  }

  const db = adminDb();
  const branchSet = new Set(actor.accessibleBranchIds);

  for (const t of targets) {
    if (['all_students', 'all_staff', 'all_members', 'all_enquiries'].includes(t.audience_type)) {
      if (!hasAllBranches(actor)) {
        throw new AppError(403, 'INSTITUTE_WIDE_TARGET_FORBIDDEN', 'Institute-wide targeting requires full branch access');
      }
      continue;
    }
    if (['branch_students', 'branch_staff', 'branch_enquiries'].includes(t.audience_type)) {
      if (!canAccessBranch(actor, t.branch_id!)) throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unauthorized branch target');
      const { data: branch, error } = await db.from('institute_branches')
        .select('id,status').eq('institute_id', actor.instituteId).eq('id', t.branch_id!).maybeSingle();
      if (error) throw dbError();
      if (!branch || branch.status !== 'active') throw new AppError(400, 'INVALID_TARGET', 'Target branch is unavailable');
      continue;
    }
    if (t.audience_type === 'course') {
      const { data: course, error } = await db.from('academic_courses')
        .select('id,status').eq('institute_id', actor.instituteId).eq('id', t.course_id!).maybeSingle();
      if (error) throw dbError();
      if (!course || course.status !== 'active') throw new AppError(400, 'INVALID_TARGET', 'Target course is unavailable');
      if (!hasAllBranches(actor)) {
        const { data: links, error: lErr } = await db.from('academic_course_branches')
          .select('branch_id').eq('institute_id', actor.instituteId).eq('course_id', t.course_id!);
        if (lErr) throw dbError();
        if (!(links ?? []).some((l) => branchSet.has(l.branch_id))) {
          throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unauthorized course target');
        }
      }
      continue;
    }
    if (t.audience_type === 'batch') {
      const { data: batch, error } = await db.from('academic_batches')
        .select('id,branch_id,status').eq('institute_id', actor.instituteId).eq('id', t.batch_id!).maybeSingle();
      if (error) throw dbError();
      if (!batch || !['upcoming', 'active'].includes(batch.status)) throw new AppError(400, 'INVALID_TARGET', 'Target batch is unavailable');
      if (!canAccessBranch(actor, batch.branch_id)) throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unauthorized batch target');
      continue;
    }
    if (t.audience_type === 'student') {
      const { data: student, error } = await db.from('students')
        .select('id,status').eq('institute_id', actor.instituteId).eq('id', t.student_id!).maybeSingle();
      if (error) throw dbError();
      if (!student || student.status !== 'active') throw new AppError(400, 'INVALID_TARGET', 'Target student is unavailable');
      if (!hasAllBranches(actor)) {
        const { data: enrollments, error: eErr } = await db.from('student_enrollments')
          .select('branch_id').eq('institute_id', actor.instituteId).eq('student_id', t.student_id!)
          .in('status', ['active', 'on_hold']);
        if (eErr) throw dbError();
        if (!(enrollments ?? []).some((e) => branchSet.has(e.branch_id))) {
          throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unauthorized student target');
        }
      }
      continue;
    }
    if (t.audience_type === 'member') {
      const { data: member, error } = await db.from('institute_members')
        .select('id,status').eq('institute_id', actor.instituteId).eq('id', t.member_id!).maybeSingle();
      if (error) throw dbError();
      if (!member || member.status !== 'active') throw new AppError(400, 'INVALID_TARGET', 'Target member is unavailable');
      if (!hasAllBranches(actor)) {
        const { data: mbs, error: mbErr } = await db.from('institute_member_branches')
          .select('branch_id').eq('institute_id', actor.instituteId).eq('member_id', t.member_id!);
        if (mbErr) throw dbError();
        if (!(mbs ?? []).some((m) => branchSet.has(m.branch_id))) {
          throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unauthorized member target');
        }
      }
      continue;
    }
    if (t.audience_type === 'enquiry') {
      const { data: enq, error } = await db.from('student_enquiries')
        .select('id,branch_id,status').eq('institute_id', actor.instituteId).eq('id', t.enquiry_id!).maybeSingle();
      if (error) throw dbError();
      if (!enq) throw new AppError(400, 'INVALID_TARGET', 'Target enquiry is unavailable');
      // Align with private.can_access_student_enquiry: enquiries without a branch are accessible to enquiry-authorized staff.
      if (!hasAllBranches(actor) && enq.branch_id !== null && !branchSet.has(enq.branch_id)) {
        throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Unauthorized enquiry target');
      }
    }
  }

  return targets;
}

function recordChannel(
  summary: ManualAudienceSummary['channel_summary'],
  ch: Channel,
  status: 'eligible' | 'deferred' | 'suppressed' | 'invalid',
) {
  summary[ch] ??= { eligible: 0, deferred: 0, suppressed: 0, invalid: 0 };
  summary[ch][status] += 1;
}

function recordReason(reasons: Record<string, number>, reason: string) {
  reasons[reason] = (reasons[reason] ?? 0) + 1;
}

async function latestConsentMap(
  instituteId: string,
  subjectKind: 'student' | 'member',
  ids: string[],
  cat: Category,
  externalChannels: Exclude<Channel, 'in_app'>[],
) {
  const map = new Map<string, { action: string; guardian_key: string | null }>();
  if (ids.length === 0 || externalChannels.length === 0) return map;
  const db = adminDb();
  const column = subjectKind === 'member' ? 'member_id' : 'student_id';
  for (const part of chunk(ids)) {
    const { data, error } = await db.from('communication_consent_events')
      .select('student_id,member_id,subject_type,channel,destination_hash,action,guardian_key,effective_at,id')
      .eq('institute_id', instituteId)
      .eq('category', cat)
      .in('channel', externalChannels)
      .in(column, part)
      .order('effective_at', { ascending: false })
      .order('id', { ascending: false });
    if (error) throw dbError();
    for (const row of data ?? []) {
      const subjectId = subjectKind === 'member' ? row.member_id : row.student_id;
      const key = `${subjectId}:${row.subject_type}:${row.channel}:${row.destination_hash}`;
      if (!map.has(key)) map.set(key, { action: row.action, guardian_key: row.guardian_key });
    }
  }
  return map;
}

/**
 * Resolves individual and bulk manual communication audiences (students, guardians, members, enquiries)
 * with union semantics, strict tenant/branch/enquiry RBAC, bounded queries, and smart guardian deduplication.
 */
export async function resolveManualAudience(input: {
  actor: ManualAudienceActor;
  requestType: 'individual' | 'bulk';
  targets: ManualTargetInput[];
  recipientCategories: ManualRecipientType[];
  channels: Channel[];
  category: Category;
  personalizedForStudent: boolean;
  now?: Date;
}): Promise<{
  recipients: ResolvedManualRecipient[];
  summary: ManualAudienceSummary;
  instituteName: string;
  timezone: string;
  policy: NonNullable<Awaited<ReturnType<typeof loadSettings>>>['policy'];
}> {
  const now = input.now ?? new Date();
  const targets = await validateTargets(input.actor, input.targets, input.requestType, input.recipientCategories);
  const settings = await loadSettings(input.actor.instituteId);
  if (!settings || settings.status !== 'active') {
    throw new AppError(403, 'INSTITUTE_UNAVAILABLE', 'Active institute required');
  }
  const db = adminDb();
  const { data: inst, error: instErr } = await db.from('institutes')
    .select('name').eq('id', input.actor.instituteId).single();
  if (instErr || !inst) throw dbError();

  const instituteId = input.actor.instituteId;
  const includeStudents = input.recipientCategories.includes('student');
  const includeMembers = input.recipientCategories.includes('member');
  const includeEnquiries = input.recipientCategories.includes('enquiry');
  const externalChannels = input.channels.filter((c): c is Exclude<Channel, 'in_app'> => c !== 'in_app');
  const includeGuardians = input.recipientCategories.includes('guardian') && externalChannels.length > 0;
  const today = localDateForTimezone(now, settings.timezone);
  const branchRestriction = hasAllBranches(input.actor) ? null : new Set(input.actor.accessibleBranchIds);

  const studentIds = new Set<string>();
  const memberIds = new Set<string>();
  const enquiryIds = new Set<string>();

  for (const t of targets) {
    if (t.audience_type === 'all_students' || t.audience_type === 'all_members') {
      if (includeStudents || includeGuardians) {
        const { data, error } = await db.from('students').select('id').eq('institute_id', instituteId).eq('status', 'active').limit(MAX_BULK_RECIPIENTS + 1);
        if (error) throw dbError();
        for (const r of data ?? []) studentIds.add(r.id);
      }
    }
    if (t.audience_type === 'all_staff' || t.audience_type === 'all_members') {
      if (includeMembers) {
        const { data, error } = await db.from('institute_members').select('id').eq('institute_id', instituteId).eq('status', 'active').limit(MAX_BULK_RECIPIENTS + 1);
        if (error) throw dbError();
        for (const r of data ?? []) memberIds.add(r.id);
      }
    }
    if (t.audience_type === 'all_enquiries' && includeEnquiries) {
      const { data, error } = await db.from('student_enquiries').select('id').eq('institute_id', instituteId).limit(MAX_BULK_RECIPIENTS + 1);
      if (error) throw dbError();
      for (const r of data ?? []) enquiryIds.add(r.id);
    }
    if (t.audience_type === 'branch_students' && (includeStudents || includeGuardians)) {
      const { data, error } = await db.from('student_enrollments').select('student_id')
        .eq('institute_id', instituteId).eq('branch_id', t.branch_id!).in('status', ['active', 'on_hold']);
      if (error) throw dbError();
      for (const r of data ?? []) studentIds.add(r.student_id);
    }
    if (t.audience_type === 'branch_staff' && includeMembers) {
      const [allBranch, scoped] = await Promise.all([
        db.from('institute_members').select('id').eq('institute_id', instituteId).eq('status', 'active').eq('branch_access_type', 'all'),
        db.from('institute_member_branches').select('member_id').eq('institute_id', instituteId).eq('branch_id', t.branch_id!),
      ]);
      if (allBranch.error || scoped.error) throw dbError();
      for (const r of allBranch.data ?? []) memberIds.add(r.id);
      for (const r of scoped.data ?? []) memberIds.add(r.member_id);
    }
    if (t.audience_type === 'branch_enquiries' && includeEnquiries) {
      const { data, error } = await db.from('student_enquiries').select('id')
        .eq('institute_id', instituteId).eq('branch_id', t.branch_id!);
      if (error) throw dbError();
      for (const r of data ?? []) enquiryIds.add(r.id);
    }
    if (t.audience_type === 'course' && (includeStudents || includeGuardians)) {
      let q = db.from('student_enrollments').select('student_id,branch_id')
        .eq('institute_id', instituteId).eq('course_id', t.course_id!).in('status', ['active', 'on_hold']);
      if (branchRestriction) q = q.in('branch_id', [...branchRestriction]);
      const { data, error } = await q;
      if (error) throw dbError();
      for (const r of data ?? []) studentIds.add(r.student_id);
    }
    if (t.audience_type === 'batch' && (includeStudents || includeGuardians)) {
      const { data: assigns, error } = await db.from('student_batch_assignments').select('enrollment_id')
        .eq('institute_id', instituteId).eq('batch_id', t.batch_id!)
        .lte('start_date', today).or(`end_date.is.null,end_date.gte.${today}`);
      if (error) throw dbError();
      const enrollmentIds = [...new Set((assigns ?? []).map((a) => a.enrollment_id))];
      for (const part of chunk(enrollmentIds)) {
        const { data: ens, error: eErr } = await db.from('student_enrollments').select('student_id')
          .eq('institute_id', instituteId).in('id', part).in('status', ['active', 'on_hold']);
        if (eErr) throw dbError();
        for (const r of ens ?? []) studentIds.add(r.student_id);
      }
    }
    if (t.audience_type === 'student' && (includeStudents || includeGuardians)) studentIds.add(t.student_id!);
    if (t.audience_type === 'member' && includeMembers) memberIds.add(t.member_id!);
    if (t.audience_type === 'enquiry' && includeEnquiries) enquiryIds.add(t.enquiry_id!);
  }

  if (studentIds.size + memberIds.size + enquiryIds.size > MAX_BULK_RECIPIENTS) {
    throw new AppError(400, 'BULK_LIMIT_EXCEEDED', `Maximum ${MAX_BULK_RECIPIENTS} base recipients allowed per request`);
  }

  const students: StudentRow[] = [];
  for (const part of chunk([...studentIds])) {
    const { data, error } = await db.from('students')
      .select('id,first_name,last_name,status,auth_id,email,phone,guardian_details,notification_preferences')
      .eq('institute_id', instituteId).eq('status', 'active').in('id', part);
    if (error) throw dbError();
    students.push(...(data ?? []));
  }
  const members: MemberRow[] = [];
  for (const part of chunk([...memberIds])) {
    const { data, error } = await db.from('institute_members')
      .select('id,first_name,last_name,status,auth_id,email,phone,notification_preferences')
      .eq('institute_id', instituteId).eq('status', 'active').in('id', part);
    if (error) throw dbError();
    members.push(...(data ?? []));
  }
  const enquiries: EnquiryRow[] = [];
  for (const part of chunk([...enquiryIds])) {
    const { data, error } = await db.from('student_enquiries')
      .select('id,student_name,guardian_name,email,phone,branch_id,status')
      .eq('institute_id', instituteId).in('id', part);
    if (error) throw dbError();
    enquiries.push(...(data ?? []));
  }

  const [studentConsents, memberConsents] = await Promise.all([
    latestConsentMap(instituteId, 'student', students.map((s) => s.id), input.category, externalChannels),
    latestConsentMap(instituteId, 'member', members.map((m) => m.id), input.category, externalChannels),
  ]);

  const summary: ManualAudienceSummary = {
    recipient_count: 0, student_count: 0, member_count: 0, guardian_count: 0, enquiry_count: 0,
    eligible_count: 0, eligible_in_app_count: 0, deferred_count: 0, suppressed_count: 0, invalid_count: 0,
    channel_summary: {}, exclusion_reasons: {},
  };
  const recipients: ResolvedManualRecipient[] = [];

  const evalPersonChannel = (
    kind: Recipient,
    subjectId: string,
    profile: StudentRow | MemberRow,
    via: Channel,
    consents: Map<string, { action: string; guardian_key: string | null }>,
    targetContact?: { hash: string; key?: string },
  ): { status: 'eligible' | 'deferred' | 'suppressed' | 'invalid'; reason: string; next_eligible_at?: string; destination_hash?: string } => {
    const prefs = readPreferences(profile.notification_preferences);
    if (via === 'in_app' && !profile.auth_id) return { status: 'invalid', reason: 'RECIPIENT_UNAVAILABLE' };
    const restricted = policyRestriction({
      institute_id: instituteId, recipient_id: subjectId, recipient_type: kind,
      channel: via, purpose: { category: input.category },
    }, settings.policy, prefs);
    if (restricted) return { status: 'suppressed', reason: restricted };
    if (via === 'in_app') {
      // Quiet hours apply to external communication only, never in-app notifications (COM-BE-27).
      return { status: 'eligible', reason: 'ELIGIBLE' };
    }
    const contact = targetContact ?? contacts(
      { instituteId, id: subjectId, kind: kind === 'member' ? 'member' : 'student' }, profile, via,
    ).find((c) => c.kind === kind);
    if (!contact) return { status: 'invalid', reason: 'CONTACT_UNAVAILABLE' };
    const decision = consents.get(`${subjectId}:${kind}:${via}:${contact.hash}`);
    // COM-BE-41 permits verified consented email to enter the managed Resend
    // preparation path. Other external channels and automatic eligibility stay fail-closed.
    const consent = resolveManualExternalConsentStatus({
      channel: via,
      action: decision?.action,
      guardianMatchesCurrentContact: decision?.guardian_key === (contact.key ?? null),
    });
    if (consent.status !== 'eligible') return consent;
    if (via === 'email') {
      const nextEligibleAt = quietUntil(input.now ?? new Date(), settings.timezone, settings.policy.quiet_hours);
      if (nextEligibleAt) return { status: 'deferred', reason: 'QUIET_HOURS', next_eligible_at: nextEligibleAt, destination_hash: contact.hash };
    }
    return { ...consent, destination_hash: contact.hash };
  };

  if (includeStudents) {
    for (const s of students) {
      const channelResults: ResolvedManualRecipient['channel_summary'] = {};
      let destinationHash: string | null = null;
      for (const via of input.channels) {
        const res = evalPersonChannel('student', s.id, s, via, studentConsents);
        const { destination_hash: contactHash, ...summaryResult } = res;
        channelResults[via] = summaryResult;
        if (via === 'email' && contactHash) destinationHash = contactHash;
        recordChannel(summary.channel_summary, via, res.status);
      }
      const inApp = channelResults.in_app;
      const inAppEligible = Boolean(inApp && (inApp.status === 'eligible' || inApp.status === 'deferred'));
      const primary = inApp ?? Object.values(channelResults)[0] ?? { status: 'suppressed', reason: 'NO_CHANNEL' };
      if (primary.status === 'eligible') summary.eligible_count += 1;
      else if (primary.status === 'deferred') summary.deferred_count += 1;
      else if (primary.status === 'invalid') summary.invalid_count += 1;
      else summary.suppressed_count += 1;
      if (inAppEligible) summary.eligible_in_app_count += 1;
      if (primary.reason !== 'ELIGIBLE') recordReason(summary.exclusion_reasons, primary.reason);
      summary.student_count += 1;
      const masked = input.channels.includes('email') ? maskEmail(s.email) : maskPhone(s.phone);
      recipients.push({
        recipient_type: 'student', student_id: s.id, member_id: null, guardian_slot: null, enquiry_id: null,
        destination_hash: destinationHash, destination_masked: masked, in_app_eligible: inAppEligible,
        eligibility_status: primary.status as ResolvedManualRecipient['eligibility_status'],
        eligibility_reason: primary.reason, channel_summary: channelResults,
        variables: { institute_name: inst.name, student_name: fullName(s.first_name, s.last_name) },
      });
    }
  }

  if (includeMembers) {
    for (const m of members) {
      const channelResults: ResolvedManualRecipient['channel_summary'] = {};
      let destinationHash: string | null = null;
      for (const via of input.channels) {
        const res = evalPersonChannel('member', m.id, m, via, memberConsents);
        const { destination_hash: contactHash, ...summaryResult } = res;
        channelResults[via] = summaryResult;
        if (via === 'email' && contactHash) destinationHash = contactHash;
        recordChannel(summary.channel_summary, via, res.status);
      }
      const inApp = channelResults.in_app;
      const inAppEligible = Boolean(inApp && (inApp.status === 'eligible' || inApp.status === 'deferred'));
      const primary = inApp ?? Object.values(channelResults)[0] ?? { status: 'suppressed', reason: 'NO_CHANNEL' };
      if (primary.status === 'eligible') summary.eligible_count += 1;
      else if (primary.status === 'deferred') summary.deferred_count += 1;
      else if (primary.status === 'invalid') summary.invalid_count += 1;
      else summary.suppressed_count += 1;
      if (inAppEligible) summary.eligible_in_app_count += 1;
      if (primary.reason !== 'ELIGIBLE') recordReason(summary.exclusion_reasons, primary.reason);
      summary.member_count += 1;
      const masked = input.channels.includes('email') ? maskEmail(m.email) : maskPhone(m.phone);
      recipients.push({
        recipient_type: 'member', student_id: null, member_id: m.id, guardian_slot: null, enquiry_id: null,
        destination_hash: destinationHash, destination_masked: masked, in_app_eligible: inAppEligible,
        eligibility_status: primary.status as ResolvedManualRecipient['eligibility_status'],
        eligibility_reason: primary.reason, channel_summary: channelResults,
        variables: { institute_name: inst.name, student_name: fullName(m.first_name, m.last_name) },
      });
    }
  }

  // Guardians: external channels only. Deduplicate shared destinations when NOT personalized per student;
  // preserve distinct personalized messages when student-specific variables apply.
  if (includeGuardians && permits(input.category, 'guardian')) {
    const seen = new Set<string>();
    for (const s of students) {
      for (const via of externalChannels) {
        const gContacts = contacts({ instituteId, id: s.id, kind: 'student' }, s, via)
          .filter((c) => c.kind === 'guardian' && c.slot !== undefined);
        const guardiansArr = Array.isArray(s.guardian_details) ? s.guardian_details : [];
        for (const item of gContacts) {
          const dedupKey = input.personalizedForStudent
            ? `${s.id}:${via}:${item.hash}`
            : `${via}:${item.hash}`;
          if (seen.has(dedupKey)) continue;
          seen.add(dedupKey);
          const gRaw = guardiansArr[item.slot!] as { name?: string; email?: string; phone?: string } | undefined;
          const res = evalPersonChannel('guardian', s.id, s, via, studentConsents, item);
          recordChannel(summary.channel_summary, via, res.status);
          recordReason(summary.exclusion_reasons, res.reason);
          if (res.status === 'invalid') summary.invalid_count += 1;
          else if (res.status === 'deferred') summary.deferred_count += 1;
          else if (res.status === 'eligible') summary.eligible_count += 1;
          else summary.suppressed_count += 1;
          summary.guardian_count += 1;
          recipients.push({
            recipient_type: 'guardian', student_id: s.id, member_id: null, guardian_slot: item.slot!, enquiry_id: null,
            destination_hash: item.hash,
            destination_masked: via === 'email' ? maskEmail(gRaw?.email) : maskPhone(gRaw?.phone),
            in_app_eligible: false, eligibility_status: res.status, eligibility_reason: res.reason,
            channel_summary: { [via]: res },
            variables: {
              institute_name: inst.name,
              student_name: fullName(s.first_name, s.last_name),
              ...(gRaw?.name ? { guardian_name: gRaw.name } : {}),
            },
          });
        }
      }
    }
  }

  // Enquiries: external channels only (no authenticated portal account -> never in-app).
  if (includeEnquiries) {
    for (const e of enquiries) {
      const channelResults: ResolvedManualRecipient['channel_summary'] = {};
      for (const via of input.channels) {
        if (via === 'in_app') {
          channelResults.in_app = { status: 'invalid', reason: 'UNSUPPORTED_RECIPIENT_CHANNEL' };
        } else if (!settings.policy.channels[via]) {
          channelResults[via] = { status: 'suppressed', reason: 'CHANNEL_DISABLED' };
        } else if (!settings.policy.categories[input.category]) {
          channelResults[via] = { status: 'suppressed', reason: 'CATEGORY_DISABLED' };
        } else if (settings.policy.category_channels[input.category][via] === false) {
          channelResults[via] = { status: 'suppressed', reason: 'CATEGORY_CHANNEL_DISABLED' };
        } else if (via === 'email' ? !e.email : !e.phone) {
          channelResults[via] = { status: 'invalid', reason: 'CONTACT_UNAVAILABLE' };
        } else {
          // Enquiries fail closed until consent & external policy are approved.
          channelResults[via] = { status: 'suppressed', reason: 'CONSENT_MISSING' };
        }
        recordChannel(summary.channel_summary, via, channelResults[via]!.status as 'eligible' | 'deferred' | 'suppressed' | 'invalid');
      }
      const primary = Object.values(channelResults)[0] ?? { status: 'invalid', reason: 'NO_CHANNEL' };
      if (primary.status === 'invalid') summary.invalid_count += 1;
      else if (primary.status === 'deferred') summary.deferred_count += 1;
      else if (primary.status === 'eligible') summary.eligible_count += 1;
      else summary.suppressed_count += 1;
      recordReason(summary.exclusion_reasons, primary.reason);
      summary.enquiry_count += 1;
      const masked = input.channels.includes('email') ? maskEmail(e.email) : maskPhone(e.phone);
      recipients.push({
        recipient_type: 'enquiry', student_id: null, member_id: null, guardian_slot: null, enquiry_id: e.id,
        destination_hash: null, destination_masked: masked, in_app_eligible: false,
        eligibility_status: primary.status as ResolvedManualRecipient['eligibility_status'],
        eligibility_reason: primary.reason, channel_summary: channelResults,
        variables: {
          institute_name: inst.name,
          enquiry_name: e.student_name,
          ...(e.guardian_name ? { guardian_name: e.guardian_name } : {}),
        },
      });
    }
  }

  summary.recipient_count = recipients.length;
  return { recipients, summary, instituteName: inst.name, timezone: settings.timezone, policy: settings.policy };
}
