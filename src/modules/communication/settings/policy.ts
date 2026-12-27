import { z } from 'zod';
import { OUTBOX_EVENT_TYPES, type OutboxEvent } from '../outbox/contracts.js';

export const channel = z.enum(['in_app', 'email', 'sms', 'whatsapp']);
export const external = channel.exclude(['in_app']);
export const category = z.enum(['announcement', 'enquiry', 'student', 'fees', 'attendance', 'academic', 'exam', 'website', 'communication']);
export const recipient = z.enum(['student', 'member', 'guardian']);
export type Channel = z.infer<typeof channel>;
export type Category = z.infer<typeof category>;
export type Recipient = z.infer<typeof recipient>;
type Configurable = Exclude<OutboxEvent['event_type'], `auth.${string}` | `platform.${string}`>;
export const configurableEvents = OUTBOX_EVENT_TYPES.filter((key): key is Configurable =>
  !key.startsWith('auth.') && !key.startsWith('platform.'));
export function eventCategory(key: Configurable): Category {
  const family = key.split('.')[0];
  return family === 'ranking' || family === 'reward' ? 'exam' : category.parse(family);
}

const audiences: Record<Category, Recipient[]> = {
  enquiry: ['member'], website: ['member'], communication: ['member'],
  announcement: ['student', 'member'],
  academic: ['student', 'member', 'guardian'],
  exam: ['student', 'member', 'guardian'],
  student: ['student', 'member', 'guardian'], fees: ['student', 'member', 'guardian'],
  attendance: ['student', 'member', 'guardian'],
};
export const permits = (purpose: Category, target: Recipient) => audiences[purpose].includes(target);
const unique = <T>(values: T[]) => values.length === new Set(values).size;
const targetPolicy = z.strictObject({
  enabled: z.boolean(),
  recipients: z.array(recipient).min(1).max(3).refine(unique),
  channels: z.array(channel).min(1).max(4).refine(unique),
});
type TargetPolicy = z.infer<typeof targetPolicy>;
function validTargets(purpose: Category, policy: TargetPolicy) {
  return policy.recipients.every(target => permits(purpose, target)
    && (target !== 'guardian' || policy.channels.some(c => c !== 'in_app')));
}
const events = z.partialRecord(z.enum(configurableEvents), targetPolicy).refine(policies =>
  Object.entries(policies).every(([key, policy]) => validTargets(eventCategory(key as Configurable), policy)));
const reminderCategories = {
  enquiry_follow_up: 'enquiry', fee_upcoming: 'fees', fee_overdue: 'fees',
  assignment_deadline: 'academic', exam_schedule: 'exam',
} as const;
export const reminder = z.enum(reminderCategoriesKeys());
function reminderCategoriesKeys() {
  return Object.keys(reminderCategories) as (keyof typeof reminderCategories)[];
}
export const reminderCategory = (key: z.infer<typeof reminder>) => reminderCategories[key];
const offsets = (min: number, max: number) => z.array(z.number().int().min(min).max(max)).min(1).max(10).refine(unique);
const reminders = z.strictObject({
  enquiry_follow_up: targetPolicy.extend({ at_due: z.literal(true) }),
  fee_upcoming: targetPolicy.extend({ days_before: offsets(0, 90) }),
  fee_overdue: targetPolicy.extend({ days_after: offsets(1, 90) }),
  assignment_deadline: targetPolicy.extend({ hours_before: offsets(1, 168) }),
  exam_schedule: targetPolicy.extend({ hours_before: z.number().int().min(1).max(168) }),
}).partial().refine(entries => reminder.options.every(key => {
  const policy = entries[key];
  return !policy || validTargets(reminderCategory(key), policy);
}));
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const quiet = z.strictObject({ enabled: z.boolean(), start: time, end: time });
const guardians = z.strictObject({ enabled: z.boolean(), targeting: z.enum(['primary', 'all']) });
const flags = {
  channels: z.partialRecord(channel, z.boolean()),
  categories: z.partialRecord(category, z.boolean()),
};
export const preferencesPatch = z.strictObject(flags).partial()
  .refine(p => !!(Object.keys(p.channels ?? {}).length || Object.keys(p.categories ?? {}).length));
export const preferencesSchema = z.strictObject({
  ...flags, version: z.literal(1), updated_at: z.iso.datetime({ offset: true }).nullable(),
});
export type Preferences = z.infer<typeof preferencesSchema>;
export const policySchema = z.strictObject({
  channels: z.record(channel, z.boolean()), categories: z.record(category, z.boolean()),
  events, reminders, guardians, quiet_hours: quiet.refine(q => q.start !== q.end),
});
export type Policy = z.infer<typeof policySchema>;
export const version = z.number().int().min(0).max(2147483646);
export const settingsPatch = z.strictObject({
  ...flags, events, reminders, guardians: guardians.partial(), quiet_hours: quiet.partial(),
}).partial().extend({ expected_version: version }).refine(value =>
  Object.entries(value).some(([k, v]) => k !== 'expected_version' && Object.keys(v).length > 0));
export const eventPatch = z.strictObject({ expected_version: version, events: events.refine(e => Object.keys(e).length > 0) });
export const reminderPut = z.strictObject({ expected_version: version, reminders });

/**
 * Approved business-event recipient intent matrix (COM-BE-29).
 * Separate from active default in-app channels so guardian intent never
 * implicitly activates paid external channels or creates guardian accounts.
 */
export const DEFAULT_EVENT_RECIPIENT_INTENT = {
  'student.admission_confirmed': { student: true, guardian: true, faculty: false },
  'student.batch_assignment_changed': { student: true, guardian: false, faculty: false },
  'fees.installment_reminder_due': { student: true, guardian: true, faculty: false },
  'fees.payment_confirmed': { student: true, guardian: true, faculty: false },
  'attendance.absence_finalized': { student: true, guardian: true, faculty: false },
  'academic.holiday_changed': { student: true, guardian: true, faculty: true },
  'academic.lecture_rescheduled': { student: true, guardian: false, faculty: true },
  'academic.lecture_cancelled': { student: true, guardian: false, faculty: true },
  'academic.material_published': { student: true, guardian: false, faculty: false },
  'academic.assignment_published': { student: true, guardian: false, faculty: false },
  'academic.assignment_deadline_changed': { student: true, guardian: false, faculty: false },
  'academic.assignment_evaluated': { student: true, guardian: false, faculty: false },
  'exam.scheduled': { student: true, guardian: true, faculty: false },
  'exam.approaching': { student: true, guardian: true, faculty: false },
  'exam.results_published': { student: true, guardian: true, faculty: false },
} as const satisfies Partial<Record<Configurable, { student: boolean; guardian: boolean; faculty: boolean }>>;

export type EventRecipientIntentKey = keyof typeof DEFAULT_EVENT_RECIPIENT_INTENT;

/**
 * Supported in-app system event defaults shared with SQL handlers
 * (COM-BE-27 / COM-BE-28 / COM-BE-29). External paid channels are never
 * enabled by default, and incomplete/unimplemented events are excluded.
 */
export const DEFAULT_EVENT_POLICIES: Readonly<Partial<Record<Configurable, TargetPolicy>>> = {
  // COM-BE-19 / COM-BE-28 — student lifecycle & enquiry notifications
  'enquiry.created': { enabled: true, recipients: ['member'], channels: ['in_app'] },
  'enquiry.assigned': { enabled: true, recipients: ['member'], channels: ['in_app'] },
  'student.admission_confirmed': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'student.batch_assignment_changed': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  // COM-BE-20 / COM-BE-32 — fee transactions & lifecycle
  'fees.agreement_available': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'fees.installment_due_date_changed': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'fees.payment_confirmed': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'fees.receipt_available': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'fees.adjustment_applied': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'fees.refund_processed': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  // COM-BE-21 / COM-BE-29 — academic, attendance & examinations (faculty in-app for lectures & holidays)
  'attendance.absence_finalized': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'attendance.corrected': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'academic.lecture_rescheduled': { enabled: true, recipients: ['student', 'member'], channels: ['in_app'] },
  'academic.lecture_cancelled': { enabled: true, recipients: ['student', 'member'], channels: ['in_app'] },
  'academic.holiday_changed': { enabled: true, recipients: ['student', 'member'], channels: ['in_app'] },
  'academic.material_published': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'academic.assignment_published': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'academic.assignment_deadline_changed': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'academic.assignment_evaluated': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'exam.scheduled': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'exam.schedule_changed': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'exam.cancelled': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'exam.results_published': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'exam.results_corrected': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  // COM-BE-32 — rankings & rewards
  'ranking.published': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  'reward.status_changed': { enabled: true, recipients: ['student'], channels: ['in_app'] },
  // COM-BE-22 — website publication & communication credit purchases
  'website.publication_changed': { enabled: true, recipients: ['member'], channels: ['in_app'] },
  'communication.purchase_confirmed': { enabled: true, recipients: ['member'], channels: ['in_app'] },
};

const defaultCategories = () => Object.fromEntries(category.options.map(key => [key, true])) as Record<Category, boolean>;

export function defaultStoredPolicy(settings: unknown): Policy {
  const legacy = z.object({ communication: z.object({
    email_enabled: z.boolean().optional(), sms_enabled: z.boolean().optional(), whatsapp_enabled: z.boolean().optional(),
  }).optional() }).safeParse(settings).data?.communication;
  return policySchema.parse({
    channels: { in_app: true, email: legacy?.email_enabled ?? false, sms: legacy?.sms_enabled ?? false,
      whatsapp: legacy?.whatsapp_enabled ?? false },
    categories: defaultCategories(),
    events: {}, reminders: {}, guardians: { enabled: false, targeting: 'primary' },
    quiet_hours: { enabled: true, start: '21:00', end: '08:00' },
  });
}

/**
 * Approved default reminder schedules (COM-BE-30 / COM-BE-31 / DEC-2026-062).
 * subscription_expiry remains for subsequent tasks.
 */
export const DEFAULT_REMINDER_POLICIES: Readonly<z.infer<typeof reminders>> = {
  enquiry_follow_up: { enabled: true, recipients: ['member'], channels: ['in_app'], at_due: true },
  fee_upcoming: { enabled: true, recipients: ['student'], channels: ['in_app'], days_before: [3, 0] },
  fee_overdue: { enabled: true, recipients: ['student'], channels: ['in_app'], days_after: [3, 6, 9, 12, 15] },
  assignment_deadline: { enabled: true, recipients: ['student'], channels: ['in_app'], hours_before: [24] },
  exam_schedule: { enabled: true, recipients: ['student'], channels: ['in_app'], hours_before: 24 },
};

export function resolveEffectivePolicy(stored: Policy): Policy {
  return policySchema.parse({
    channels: {
      in_app: stored.channels.in_app ?? true,
      email: stored.channels.email ?? false,
      sms: stored.channels.sms ?? false,
      whatsapp: stored.channels.whatsapp ?? false,
    },
    categories: { ...defaultCategories(), ...stored.categories },
    events: { ...DEFAULT_EVENT_POLICIES, ...stored.events },
    reminders: { ...DEFAULT_REMINDER_POLICIES, ...stored.reminders },
    guardians: {
      enabled: stored.guardians.enabled ?? false,
      targeting: stored.guardians.targeting ?? 'primary',
    },
    quiet_hours: {
      enabled: stored.quiet_hours.enabled ?? true,
      start: stored.quiet_hours.start ?? '21:00',
      end: stored.quiet_hours.end ?? '08:00',
    },
  });
}

export function defaultPolicy(settings: unknown): Policy {
  return resolveEffectivePolicy(defaultStoredPolicy(settings));
}

export function mergePolicy(old: Policy, changes: z.infer<typeof settingsPatch>, replaceReminders: boolean) {
  return policySchema.parse({
    channels: { ...old.channels, ...changes.channels },
    categories: { ...old.categories, ...changes.categories },
    quiet_hours: { ...old.quiet_hours, ...changes.quiet_hours },
    guardians: { ...old.guardians, ...changes.guardians },
    events: { ...old.events, ...changes.events },
    reminders: replaceReminders ? changes.reminders : { ...old.reminders, ...changes.reminders },
  });
}
