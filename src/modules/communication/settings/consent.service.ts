import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { env } from '../../../config/env.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { emailSchema, phoneSchema } from '../../../utils/validation.js';
import { category, external, permits, type Recipient } from './policy.js';
import { databaseError, type Subject } from './settings.service.js';

export const consentFilter = z.strictObject({ channel: external, category });
export const decision = consentFilter.extend({
  contact_ref: z.string().regex(/^[a-f0-9]{64}$/),
  action: z.enum(['consent', 'revoke', 'opt_out']),
});
export const staffDecision = decision.extend({ evidence_document_id: z.uuid().optional() })
  .refine(v => (v.action === 'consent') === !!v.evidence_document_id);
type Filter = z.infer<typeof consentFilter>;
type Contact = { kind: Recipient; ref: string; hash: string; slot?: number; key?: string; primary?: boolean };
type Profile = { email: string | null; phone: string | null; guardian_details?: unknown };
const guardian = z.object({
  name: z.string().trim().min(1), relationship: z.string().trim().min(1),
  email: z.string().nullish(), phone: z.string().nullish(), is_primary: z.boolean().optional(),
});

function fingerprint(...parts: string[]) {
  const key = env.COMMUNICATION_CONSENT_KEY;
  const local = env.NODE_ENV !== 'production' && /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(env.SUPABASE_URL ?? '');
  const secret = key && /^[a-f0-9]{64}$/i.test(key) ? Buffer.from(key, 'hex')
    : !key && local ? env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY : undefined;
  if (!secret) throw new AppError(503, 'CONSENT_KEY_UNAVAILABLE', 'Contact verification is unavailable');
  return createHmac('sha256', secret).update(JSON.stringify(['communication-consent-v1', ...parts])).digest('hex');
}

export function contacts(subject: Subject, profile: Profile, channel: Filter['channel']): Contact[] {
  const list: Contact[] = [];
  function add(person: { email?: string | null; phone?: string | null }, key?: string, slot?: number, primary?: boolean) {
    const parsed = channel === 'email' ? emailSchema.safeParse(person.email) : phoneSchema.safeParse(person.phone);
    if (!parsed.success) return;
    const kind = key ? 'guardian' : subject.kind;
    const hash = fingerprint('destination', subject.instituteId, channel, parsed.data);
    const ref = fingerprint('reference', subject.id, kind, key ?? '', hash);
    list.push({ kind, hash, ref, key, slot, primary });
  }
  add(profile);
  if (subject.kind === 'student' && Array.isArray(profile.guardian_details)) {
    profile.guardian_details.forEach((value, slot) => {
      const parsed = guardian.safeParse(value);
      if (!parsed.success) return;
      const g = parsed.data;
      const key = fingerprint('guardian', subject.instituteId, subject.id, g.name.toLowerCase(), g.relationship.toLowerCase());
      add(g, key, slot, g.is_primary);
    });
  }
  // Identical destinations resolve once for guardians. Prefer the designated primary.
  const unique = new Map<string, Contact>();
  for (const item of list) {
    const id = item.kind + item.hash;
    if (!unique.has(id) || item.primary) unique.set(id, item);
  }
  return [...unique.values()];
}

export async function latestDecision(subject: Subject, contact: Contact, filter: Filter) {
  const { data, error } = await adminDb().from('communication_consent_events')
    .select('action,guardian_key,effective_at').eq('institute_id', subject.instituteId)
    .eq(subject.kind === 'member' ? 'member_id' : 'student_id', subject.id)
    .eq('subject_type', contact.kind).eq('channel', filter.channel).eq('category', filter.category)
    .eq('destination_hash', contact.hash).order('effective_at', { ascending: false })
    .order('id', { ascending: false }).limit(1).maybeSingle();
  if (error) throw databaseError();
  // Honor suppression at a shared guardian destination. Never transfer a grant to a different guardian.
  if (!data || (data.action === 'consent' && data.guardian_key !== (contact.key ?? null))) {
    return { state: 'missing', effective_at: null };
  }
  return { state: data.action, effective_at: data.effective_at };
}

export async function loadRecipient(subject: Subject) {
  const db = adminDb();
  const result = subject.kind === 'student'
    ? await db.from('students').select('status,email,phone,guardian_details,updated_at,notification_preferences,auth_id')
      .eq('institute_id', subject.instituteId).eq('id', subject.id).maybeSingle()
    : await db.from('institute_members').select('status,email,phone,updated_at,notification_preferences,auth_id')
      .eq('institute_id', subject.instituteId).eq('id', subject.id).maybeSingle();
  if (result.error) throw databaseError();
  return result.data;
}

export async function manageConsent(subject: Subject, actor: string, filter: Filter, change?: z.infer<typeof staffDecision>) {
  const profile = await loadRecipient(subject);
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Recipient unavailable');
  const targets = contacts(subject, profile, filter.channel).filter(c => permits(filter.category, c.kind));
  if (change) {
    const target = targets.find(item => item.ref === change.contact_ref);
    if (!target) throw new AppError(409, 'CONTACT_CHANGED', 'Reload current contact options');
    const { error } = await adminDb().rpc('service_record_communication_consent', {
      p_institute_id: subject.instituteId, p_subject_type: target.kind, p_subject_id: subject.id,
      p_actor_member_id: actor, p_expected_updated_at: profile.updated_at, p_guardian_key: target.key,
      p_guardian_slot: target.slot, p_destination_hash: target.hash, p_channel: filter.channel,
      p_category: filter.category, p_action: change.action, p_evidence_document_id: change.evidence_document_id,
    });
    if (error?.code === '23514') throw new AppError(400, 'INVALID_EVIDENCE', 'Verified private consent document required');
    if (error?.code === '40001') throw new AppError(409, 'CONTACT_CHANGED', 'Reload current contact options');
    if (error?.code === '42501') throw new AppError(403, 'PERMISSION_DENIED', 'Consent access denied');
    if (error) throw databaseError();
  }
  const states = await Promise.all(targets.map(async c => ({
    subject_type: c.kind, guardian_slot: c.slot, contact_ref: c.ref, ...await latestDecision(subject, c, filter),
  })));
  return { channel: filter.channel, category: filter.category, contacts: states };
}
