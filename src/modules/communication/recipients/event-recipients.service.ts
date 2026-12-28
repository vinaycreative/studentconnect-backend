import { adminDb } from '../../../config/db.js';
import { contacts, latestDecision } from '../settings/consent.service.js';
import {
  DEFAULT_EVENT_RECIPIENT_INTENT,
  eventCategory,
  external,
  type EventRecipientIntentKey,
  type Policy,
} from '../settings/policy.js';
import { loadSettings, readPreferences } from '../settings/settings.service.js';

type ExternalChannel = (typeof external.options)[number];

export type ChannelEligibility = {
  status: 'eligible' | 'suppressed' | 'invalid';
  reason: string;
  contact_ref?: string;
};

export type ResolvedEventStudent = {
  student_id: string;
  in_app_eligible: boolean;
  in_app_reason: string;
  external_channels: Record<ExternalChannel, ChannelEligibility>;
};

export type ResolvedEventGuardian = {
  student_id: string;
  guardian_slot: number;
  destination_hash: string;
  is_primary: boolean;
  external_channels: Record<ExternalChannel, ChannelEligibility>;
};

export type ResolvedEventFaculty = {
  member_id: string;
  in_app_eligible: boolean;
  in_app_reason: string;
  external_channels: Record<ExternalChannel, ChannelEligibility>;
};

export type BusinessEventRecipientsResult = {
  institute_id: string;
  event_type: EventRecipientIntentKey;
  intent: { student: boolean; guardian: boolean; faculty: boolean };
  students: ResolvedEventStudent[];
  guardians: ResolvedEventGuardian[];
  faculty: ResolvedEventFaculty[];
  /** Always false until external delivery accounting & provider gates open (COM-BE-37). */
  external_delivery_enabled: false;
};

const EXTERNAL_CHANNELS: ExternalChannel[] = ['email', 'sms', 'whatsapp'];

function localDate(timezone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  return `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}-${parts.find((p) => p.type === 'day')?.value}`;
}

async function evaluateExternal(input: {
  instituteId: string;
  subjectId: string;
  subjectKind: 'student' | 'member';
  recipientType: 'student' | 'guardian' | 'member';
  category: ReturnType<typeof eventCategory>;
  policy: Policy;
  profile: { email: string | null; phone: string | null; guardian_details?: unknown; notification_preferences: unknown };
  channel: ExternalChannel;
  contact?: ReturnType<typeof contacts>[number];
}): Promise<ChannelEligibility> {
  if (!input.policy.channels[input.channel]) return { status: 'suppressed', reason: 'CHANNEL_DISABLED' };
  if (!input.policy.categories[input.category]) return { status: 'suppressed', reason: 'CATEGORY_DISABLED' };
  if (input.policy.category_channels[input.category][input.channel] === false) {
    return { status: 'suppressed', reason: 'CATEGORY_CHANNEL_DISABLED' };
  }
  if (input.recipientType === 'guardian' && !input.policy.guardians.enabled) {
    return { status: 'suppressed', reason: 'GUARDIAN_DISABLED' };
  }
  const prefs = readPreferences(input.profile.notification_preferences);
  if (input.recipientType !== 'guardian' && (prefs.channels[input.channel] === false || prefs.categories[input.category] === false)) {
    return { status: 'suppressed', reason: 'PREFERENCE_DISABLED' };
  }
  const subject = { instituteId: input.instituteId, id: input.subjectId, kind: input.subjectKind };
  const target = input.contact ?? contacts(subject, input.profile, input.channel).find((c) => c.kind === input.recipientType);
  if (!target) return { status: 'invalid', reason: 'CONTACT_UNAVAILABLE' };
  if (input.recipientType === 'guardian' && input.policy.guardians.targeting === 'primary' && !target.primary) {
    return { status: 'suppressed', reason: 'GUARDIAN_DISABLED', contact_ref: target.ref };
  }
  const decision = await latestDecision(subject, target, { category: input.category, channel: input.channel });
  if (decision.state === 'opt_out') return { status: 'suppressed', reason: 'OPTED_OUT', contact_ref: target.ref };
  if (decision.state === 'revoke') return { status: 'suppressed', reason: 'CONSENT_REVOKED', contact_ref: target.ref };
  if (decision.state !== 'consent') return { status: 'suppressed', reason: 'CONSENT_MISSING', contact_ref: target.ref };
  return { status: 'suppressed', reason: 'EXTERNAL_POLICY_PENDING', contact_ref: target.ref };
}

/**
 * Reusable read-only business-event recipient resolver (COM-BE-29).
 * Separates recipient resolution, in-app eligibility, and external eligibility
 * without enabling paid external channels or creating guardian accounts.
 */
export async function resolveBusinessEventRecipients(input: {
  instituteId: string;
  eventType: EventRecipientIntentKey;
  studentIds?: string[];
  facultyMemberIds?: string[];
  lectureId?: string;
  holidayId?: string;
  now?: Date;
}): Promise<BusinessEventRecipientsResult> {
  const intent = DEFAULT_EVENT_RECIPIENT_INTENT[input.eventType];
  const category = eventCategory(input.eventType);
  const now = input.now ?? new Date();
  const db = adminDb();
  const settings = await loadSettings(input.instituteId);
  if (!settings || settings.status !== 'active') {
    return {
      institute_id: input.instituteId, event_type: input.eventType, intent: { ...intent },
      students: [], guardians: [], faculty: [], external_delivery_enabled: false,
    };
  }
  const policy = settings.policy;
  const studentIdSet = new Set(input.studentIds ?? []);
  const facultyMemberIdSet = new Set(input.facultyMemberIds ?? []);

  if (input.lectureId) {
    const { data: lecture } = await db.from('academic_lectures')
      .select('id,batch_id,professor_id,starts_at')
      .eq('institute_id', input.instituteId).eq('id', input.lectureId).maybeSingle();
    if (lecture) {
      const { data: batch } = await db.from('academic_batches')
        .select('branch_id').eq('institute_id', input.instituteId).eq('id', lecture.batch_id).maybeSingle();
      if (intent.faculty && batch) {
        const { data: prof } = await db.from('institute_professors')
          .select('member_id').eq('institute_id', input.instituteId).eq('id', lecture.professor_id)
          .eq('status', 'active').maybeSingle();
        if (prof) {
          const { data: mem } = await db.from('institute_members')
            .select('id,branch_access_type').eq('institute_id', input.instituteId).eq('id', prof.member_id)
            .eq('status', 'active').maybeSingle();
          const { data: inst } = await db.from('institutes').select('owner_member_id').eq('id', input.instituteId).single();
          if (mem) {
            if (mem.id === inst?.owner_member_id || mem.branch_access_type === 'all') {
              facultyMemberIdSet.add(mem.id);
            } else {
              const { data: link } = await db.from('institute_member_branches')
                .select('branch_id').eq('institute_id', input.instituteId).eq('member_id', mem.id)
                .eq('branch_id', batch.branch_id).maybeSingle();
              if (link) facultyMemberIdSet.add(mem.id);
            }
          }
        }
      }
      if (intent.student) {
        const day = localDate(settings.timezone, new Date(lecture.starts_at));
        const { data: assigns } = await db.from('student_batch_assignments')
          .select('enrollment_id').eq('institute_id', input.instituteId).eq('batch_id', lecture.batch_id)
          .lte('start_date', day).or(`end_date.is.null,end_date.gte.${day}`);
        const enIds = [...new Set((assigns ?? []).map((a) => a.enrollment_id))];
        if (enIds.length) {
          const { data: ens } = await db.from('student_enrollments')
            .select('student_id').eq('institute_id', input.instituteId).in('id', enIds)
            .in('status', ['active', 'on_hold']);
          for (const e of ens ?? []) studentIdSet.add(e.student_id);
        }
      }
    }
  }

  if (input.holidayId) {
    const { data: holiday } = await db.from('academic_holidays')
      .select('id,branch_id').eq('institute_id', input.instituteId).eq('id', input.holidayId).maybeSingle();
    if (holiday) {
      if (intent.student || intent.guardian) {
        let eq = db.from('student_enrollments')
          .select('student_id').eq('institute_id', input.instituteId).in('status', ['active', 'on_hold']);
        if (holiday.branch_id) eq = eq.eq('branch_id', holiday.branch_id);
        const { data: ens } = await eq;
        for (const e of ens ?? []) studentIdSet.add(e.student_id);
      }
      if (intent.faculty) {
        const today = localDate(settings.timezone, now);
        const { data: profs } = await db.from('institute_professors')
          .select('id,member_id').eq('institute_id', input.instituteId).eq('status', 'active');
        const profMap = new Map((profs ?? []).map((p) => [p.id, p.member_id]));
        const memberIds = [...new Set((profs ?? []).map((p) => p.member_id))];
        if (memberIds.length) {
          if (!holiday.branch_id) {
            const { data: mems } = await db.from('institute_members')
              .select('id').eq('institute_id', input.instituteId).eq('status', 'active').in('id', memberIds);
            for (const m of mems ?? []) facultyMemberIdSet.add(m.id);
          } else {
            const [{ data: batches }, { data: branchMems }] = await Promise.all([
              db.from('academic_batches').select('id').eq('institute_id', input.instituteId).eq('branch_id', holiday.branch_id),
              db.from('institute_member_branches').select('member_id').eq('institute_id', input.instituteId)
                .eq('branch_id', holiday.branch_id).in('member_id', memberIds),
            ]);
            for (const bm of branchMems ?? []) facultyMemberIdSet.add(bm.member_id);
            const batchIds = (batches ?? []).map((b) => b.id);
            if (batchIds.length) {
              const { data: pAssigns } = await db.from('academic_professor_batch_assignments')
                .select('professor_id').eq('institute_id', input.instituteId).eq('status', 'active')
                .in('batch_id', batchIds).lte('start_date', today).or(`end_date.is.null,end_date.gte.${today}`);
              for (const pa of pAssigns ?? []) {
                const mid = profMap.get(pa.professor_id);
                if (mid) facultyMemberIdSet.add(mid);
              }
            }
          }
        }
      }
    }
  }

  const students: ResolvedEventStudent[] = [];
  const guardians: ResolvedEventGuardian[] = [];

  if ((intent.student || intent.guardian) && studentIdSet.size > 0) {
    const { data: studentRows } = await db.from('students')
      .select('id,status,auth_id,email,phone,guardian_details,notification_preferences')
      .eq('institute_id', input.instituteId).eq('status', 'active').in('id', [...studentIdSet]);

    for (const s of studentRows ?? []) {
      const prefs = readPreferences(s.notification_preferences);
      if (intent.student) {
        let inAppEligible = true;
        let inAppReason = 'ELIGIBLE';
        if (!s.auth_id) { inAppEligible = false; inAppReason = 'RECIPIENT_UNAVAILABLE'; }
        else if (!policy.channels.in_app) { inAppEligible = false; inAppReason = 'CHANNEL_DISABLED'; }
        else if (!policy.categories[category]) { inAppEligible = false; inAppReason = 'CATEGORY_DISABLED'; }
        else if (policy.category_channels[category].in_app === false) { inAppEligible = false; inAppReason = 'CATEGORY_CHANNEL_DISABLED'; }
        else if (policy.events[input.eventType]?.enabled === false) { inAppEligible = false; inAppReason = 'POLICY_DISABLED'; }
        else if (prefs.channels.in_app === false || prefs.categories[category] === false) {
          inAppEligible = false; inAppReason = 'PREFERENCE_DISABLED';
        }
        const extResults = {} as Record<ExternalChannel, ChannelEligibility>;
        for (const ch of EXTERNAL_CHANNELS) {
          extResults[ch] = await evaluateExternal({
            instituteId: input.instituteId, subjectId: s.id, subjectKind: 'student',
            recipientType: 'student', category, policy, profile: s, channel: ch,
          });
        }
        students.push({ student_id: s.id, in_app_eligible: inAppEligible, in_app_reason: inAppReason, external_channels: extResults });
      }

      if (intent.guardian) {
        // Deduplicate equivalent guardian destinations within a SINGLE student context only
        // (never merge across siblings sharing the same parent phone/email!).
        const bySlot = new Map<number, ResolvedEventGuardian>();
        for (const ch of EXTERNAL_CHANNELS) {
          const gContacts = contacts({ instituteId: input.instituteId, id: s.id, kind: 'student' }, s, ch)
            .filter((c) => c.kind === 'guardian' && c.slot !== undefined);
          for (const c of gContacts) {
            const evalResult = await evaluateExternal({
              instituteId: input.instituteId, subjectId: s.id, subjectKind: 'student',
              recipientType: 'guardian', category, policy, profile: s, channel: ch, contact: c,
            });
            const existing = bySlot.get(c.slot!);
            if (existing) {
              existing.external_channels[ch] = evalResult;
            } else {
              bySlot.set(c.slot!, {
                student_id: s.id,
                guardian_slot: c.slot!,
                destination_hash: c.hash,
                is_primary: Boolean(c.primary),
                external_channels: {
                  email: ch === 'email' ? evalResult : { status: 'invalid', reason: 'CONTACT_UNAVAILABLE' },
                  sms: ch === 'sms' ? evalResult : { status: 'invalid', reason: 'CONTACT_UNAVAILABLE' },
                  whatsapp: ch === 'whatsapp' ? evalResult : { status: 'invalid', reason: 'CONTACT_UNAVAILABLE' },
                },
              });
            }
          }
        }
        // Within one student, collapse duplicate destinations across slots preferring is_primary.
        const seen = new Map<string, ResolvedEventGuardian>();
        for (const g of bySlot.values()) {
          const key = `${s.id}:${g.destination_hash}`;
          const prev = seen.get(key);
          if (!prev || (!prev.is_primary && g.is_primary)) seen.set(key, g);
        }
        guardians.push(...seen.values());
      }
    }
  }

  const faculty: ResolvedEventFaculty[] = [];
  if (intent.faculty && facultyMemberIdSet.size > 0) {
    const { data: memberRows } = await db.from('institute_members')
      .select('id,status,auth_id,email,phone,notification_preferences')
      .eq('institute_id', input.instituteId).eq('status', 'active').in('id', [...facultyMemberIdSet]);
    for (const m of memberRows ?? []) {
      const prefs = readPreferences(m.notification_preferences);
      let inAppEligible = true;
      let inAppReason = 'ELIGIBLE';
      if (!m.auth_id) { inAppEligible = false; inAppReason = 'RECIPIENT_UNAVAILABLE'; }
      else if (!policy.channels.in_app) { inAppEligible = false; inAppReason = 'CHANNEL_DISABLED'; }
      else if (!policy.categories[category]) { inAppEligible = false; inAppReason = 'CATEGORY_DISABLED'; }
      else if (policy.category_channels[category].in_app === false) { inAppEligible = false; inAppReason = 'CATEGORY_CHANNEL_DISABLED'; }
      else if (policy.events[input.eventType]?.enabled === false) { inAppEligible = false; inAppReason = 'POLICY_DISABLED'; }
      else if (prefs.channels.in_app === false || prefs.categories[category] === false) {
        inAppEligible = false; inAppReason = 'PREFERENCE_DISABLED';
      }
      const extResults = {} as Record<ExternalChannel, ChannelEligibility>;
      for (const ch of EXTERNAL_CHANNELS) {
        extResults[ch] = await evaluateExternal({
          instituteId: input.instituteId, subjectId: m.id, subjectKind: 'member',
          recipientType: 'member', category, policy, profile: m, channel: ch,
        });
      }
      faculty.push({ member_id: m.id, in_app_eligible: inAppEligible, in_app_reason: inAppReason, external_channels: extResults });
    }
  }

  return {
    institute_id: input.instituteId,
    event_type: input.eventType,
    intent: { ...intent },
    students,
    guardians,
    faculty,
    external_delivery_enabled: false,
  };
}
