import { z } from 'zod';
import { contacts, latestDecision, loadRecipient } from './consent.service.js';
import { DEFAULT_EVENT_POLICIES, DEFAULT_REMINDER_POLICIES, channel, category, configurableEvents, eventCategory, permits, recipient, reminder, reminderCategory,
  type Policy, type Preferences, type StoredPolicy } from './policy.js';
import { loadSettings, readPreferences, type Subject } from './settings.service.js';

const inputSchema = z.strictObject({
  institute_id: z.uuid(), recipient_id: z.uuid(), recipient_type: recipient,
  channel, contact_ref: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  purpose: z.union([
    z.strictObject({ event: z.enum(configurableEvents) }),
    z.strictObject({ reminder }),
    z.strictObject({ category }),
  ]),
});
export type EligibilityInput = z.infer<typeof inputSchema>;
export type Eligibility =
  | { status: 'eligible'; reason: 'ELIGIBLE' }
  | { status: 'deferred'; reason: 'QUIET_HOURS'; next_eligible_at: string }
  | { status: 'invalid'; reason: 'RECIPIENT_UNAVAILABLE' | 'CONTACT_UNAVAILABLE' | 'CONTACT_CHANGED' }
  | { status: 'suppressed'; reason: 'CHANNEL_DISABLED' | 'CATEGORY_DISABLED' | 'CATEGORY_CHANNEL_DISABLED'
      | 'POLICY_DISABLED' | 'TARGET_DISABLED' | 'PREFERENCE_DISABLED' | 'GUARDIAN_DISABLED'
      | 'CONSENT_MISSING' | 'CONSENT_REVOKED' | 'OPTED_OUT' | 'EXTERNAL_POLICY_PENDING' };

// Step through real instants so skipped wall minutes and repeated local times are handled by IANA rules.
export function quietUntil(now: Date, timezone: string, quiet: Policy['quiet_hours']): string | null {
  if (!quiet.enabled) return null;
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
  const inside = (instant: number) => {
    const time = clock.format(instant);
    return quiet.start < quiet.end ? time >= quiet.start && time < quiet.end : time >= quiet.start || time < quiet.end;
  };
  if (!inside(now.getTime())) return null;
  let next = Math.floor(now.getTime() / 60000) * 60000 + 60000;
  while (inside(next)) next += 60000;
  return new Date(next).toISOString();
}

export function policyRestriction(input: EligibilityInput, policy: Policy | StoredPolicy, prefs: Preferences) {
  const { purpose, recipient_type: kind, channel: via } = input;
  const group = 'event' in purpose ? eventCategory(purpose.event)
    : 'reminder' in purpose ? reminderCategory(purpose.reminder) : purpose.category;
  const rules = 'event' in purpose ? (policy.events[purpose.event] ?? DEFAULT_EVENT_POLICIES[purpose.event])
    : 'reminder' in purpose ? (policy.reminders[purpose.reminder] ?? DEFAULT_REMINDER_POLICIES[purpose.reminder]) : undefined;
  // 1. Global institute channel enablement (default: in_app=true, external=false)
  if (policy.channels[via] === false || (policy.channels[via] === undefined && via !== 'in_app')) return 'CHANNEL_DISABLED';
  // 2. Business category enablement (default: true)
  if (policy.categories[group] === false) return 'CATEGORY_DISABLED';
  // 3. Category-level channel preference (unset inherits global channel)
  if (policy.category_channels?.[group]?.[via] === false) return 'CATEGORY_CHANNEL_DISABLED';
  // 4. Applicable event or reminder policy (cannot bypass layers 1–3)
  if (!('category' in purpose) && !rules?.enabled) return 'POLICY_DISABLED';
  if (!permits(group, kind) || (rules && (!rules.channels.includes(via) || !rules.recipients.includes(kind)))) return 'TARGET_DISABLED';
  // 5. Guardian & personal preferences
  if (kind === 'guardian' && (!policy.guardians.enabled || via === 'in_app')) return 'GUARDIAN_DISABLED';
  if (prefs.channels[via] === false || prefs.categories[group] === false) return 'PREFERENCE_DISABLED';
  return null;
}

/** Always resolve the current tenant, profile, policies and evidence again before delivery.
 * Authentication and platform operations use their existing independent paths. */
export async function evaluateCommunicationEligibility(value: EligibilityInput, now = new Date()): Promise<Eligibility> {
  const input = inputSchema.parse(value);
  const { recipient_type: kind, purpose, channel: via } = input;
  const subject: Subject = { instituteId: input.institute_id, id: input.recipient_id, kind: kind === 'member' ? 'member' : 'student' };
  const [settings, profile] = await Promise.all([loadSettings(subject.instituteId), loadRecipient(subject)]);
  if (settings?.status !== 'active' || profile?.status !== 'active' || (via === 'in_app' && !profile.auth_id)) {
    return { status: 'invalid', reason: 'RECIPIENT_UNAVAILABLE' };
  }
  const { policy } = settings;
  const reason = policyRestriction(input, policy, readPreferences(profile.notification_preferences));
  if (reason) return { status: 'suppressed', reason };
  if (via !== 'in_app') {
    const group = 'event' in purpose ? eventCategory(purpose.event)
      : 'reminder' in purpose ? reminderCategory(purpose.reminder) : purpose.category;
    const options = contacts(subject, profile, via).filter(c => c.kind === kind);
    const target = options.find(c => input.contact_ref ? c.ref === input.contact_ref : kind !== 'guardian');
    if (!target) return { status: 'invalid', reason: input.contact_ref ? 'CONTACT_CHANGED' : 'CONTACT_UNAVAILABLE' };
    if (kind === 'guardian' && policy.guardians.targeting === 'primary' && !target.primary) {
      return { status: 'suppressed', reason: 'GUARDIAN_DISABLED' };
    }
    const { state } = await latestDecision(subject, target, { category: group, channel: via });
    if (state === 'opt_out') return { status: 'suppressed', reason: 'OPTED_OUT' };
    if (state === 'revoke') return { status: 'suppressed', reason: 'CONSENT_REVOKED' };
    if (state !== 'consent') return { status: 'suppressed', reason: 'CONSENT_MISSING' };
    // COM-BE-45A: only the explicitly configured fee reminder event may pass
    // automatic managed-email eligibility. All other external purposes remain gated.
    if (via === 'email' && 'event' in purpose && purpose.event === 'fees.installment_reminder_due') {
      return { status: 'eligible', reason: 'ELIGIBLE' };
    }
    return { status: 'suppressed', reason: 'EXTERNAL_POLICY_PENDING' };
  }
  // Quiet hours apply to external communication only, never in-app notifications (COM-BE-27).
  void now;
  return { status: 'eligible', reason: 'ELIGIBLE' };
}
