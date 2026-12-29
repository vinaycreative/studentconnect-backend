import { z } from 'zod';

export const OUTBOX_EVENT_TYPES = [
  'auth.activation_requested',
  'auth.password_reset_requested',
  'auth.member_invitation_issued',
  'auth.student_activation_issued',
  'announcement.published',
  'communication.request_submitted',
  'enquiry.created',
  'enquiry.assigned',
  'enquiry.follow_up_due',
  'student.admission_confirmed',
  'student.enrollment_created',
  'student.batch_assignment_changed',
  'fees.installment_reminder_due',
  'fees.agreement_available',
  'fees.installment_due_date_changed',
  'fees.payment_confirmed',
  'fees.receipt_available',
  'fees.adjustment_applied',
  'fees.refund_processed',
  'attendance.absence_finalized',
  'attendance.corrected',
  'academic.lecture_published',
  'academic.lecture_rescheduled',
  'academic.lecture_cancelled',
  'academic.holiday_changed',
  'academic.material_published',
  'academic.assignment_published',
  'academic.assignment_approaching',
  'academic.assignment_deadline_changed',
  'academic.assignment_evaluated',
  'exam.scheduled',
  'exam.approaching',
  'exam.schedule_changed',
  'exam.cancelled',
  'exam.results_published',
  'exam.results_corrected',
  'ranking.published',
  'reward.status_changed',
  'website.publication_changed',
  'communication.delivery_terminal_failure',
  'communication.delivery_accounting_reconcile',
  'communication.credits_low',
  'communication.credits_depleted',
  'communication.purchase_confirmed',
  'communication.manual_credit_adjusted',
  'communication.provider_config_status_changed',
  'subscription.trial_started',
  'subscription.expiring',
  'subscription.expired',
  'subscription.renewed',
  'platform.communication.provider_event_received',
  'platform.communication.credit_payment_event_received',
  'platform.subscription.trial_started',
  'platform.subscription.expiring',
  'platform.subscription.expired',
  'platform.subscription.payment_confirmed',
] as const;

const payloadSchema = z.object({
  revision: z.number().int().nonnegative().max(2_147_483_647).optional(),
  reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/).optional(),
  source: z.enum(['api', 'website', 'system', 'platform']).optional(),
}).strict();

export const outboxEventSchema = z.object({
  institute_id: z.uuid().nullable(),
  event_type: z.enum(OUTBOX_EVENT_TYPES),
  aggregate_type: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  aggregate_id: z.uuid(),
  event_version: z.number().int().positive().max(32767).default(1),
  payload: payloadSchema.default({}),
  idempotency_key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/),
  available_at: z.iso.datetime({ offset: true }).optional(),
}).strict().superRefine((event, context) => {
  const isPlatformEvent = event.event_type.startsWith('platform.');
  if (isPlatformEvent && event.institute_id !== null) {
    context.addIssue({ code: 'custom', path: ['institute_id'], message: 'Platform events must not have institute ownership' });
  } else if (!isPlatformEvent && event.institute_id === null) {
    context.addIssue({ code: 'custom', path: ['institute_id'], message: 'Institute events require institute ownership' });
  }
});

export type OutboxEvent = z.infer<typeof outboxEventSchema>;

/**
 * Minimal, versioned lifecycle event contracts. Domain identifiers live in the
 * envelope aggregate fields; payloads intentionally exclude names, contacts,
 * notes, guardian details, and financial data.
 */
export const studentLifecycleEventSchemas = {
  'enquiry.created': z.object({ source: z.enum(['api', 'website', 'system']) }).strict(),
  'enquiry.assigned': z.object({ source: z.enum(['api', 'system']), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'enquiry.follow_up_due': z.object({ revision: z.number().int().positive(), source: z.literal('system') }).strict(),
  'student.admission_confirmed': z.object({ source: z.enum(['api', 'system']) }).strict(),
  'student.enrollment_created': z.object({ source: z.enum(['api', 'system']) }).strict(),
  'student.batch_assignment_changed': z.object({ source: z.enum(['api', 'system']) }).strict(),
} as const;

export type StudentLifecycleEventType = keyof typeof studentLifecycleEventSchemas;
export type StudentLifecycleEvent = {
  [T in StudentLifecycleEventType]: OutboxEvent & {
    event_type: T;
    event_version: 1;
    payload: z.infer<(typeof studentLifecycleEventSchemas)[T]>;
  }
}[StudentLifecycleEventType];

export const feeCommunicationEventSchemas = {
  'fees.installment_reminder_due': z.object({ source: z.literal('system') }).strict(),
  'fees.agreement_available': z.object({ source: z.literal('api') }).strict(),
  'fees.installment_due_date_changed': z.object({ source: z.literal('api'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'fees.payment_confirmed': z.object({ source: z.literal('api') }).strict(),
  'fees.receipt_available': z.object({ source: z.literal('api') }).strict(),
  'fees.adjustment_applied': z.object({ source: z.literal('api') }).strict(),
  'fees.refund_processed': z.object({ source: z.literal('api') }).strict(),
} as const;

export type FeeCommunicationEventType = keyof typeof feeCommunicationEventSchemas;
export type FeeCommunicationEvent = {
  [T in FeeCommunicationEventType]: OutboxEvent & {
    event_type: T;
    event_version: 1;
    payload: z.infer<(typeof feeCommunicationEventSchemas)[T]>;
  }
}[FeeCommunicationEventType];

export const academicCommunicationEventSchemas = {
  'attendance.absence_finalized': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'attendance.corrected': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'academic.lecture_rescheduled': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'academic.lecture_cancelled': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'academic.holiday_changed': z.object({
    source: z.literal('system'),
    revision: z.number().int().min(0).max(2_147_483_647),
    reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/).optional(),
  }).strict(),
  'academic.material_published': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'academic.assignment_published': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'academic.assignment_approaching': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'academic.assignment_deadline_changed': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'academic.assignment_evaluated': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'exam.scheduled': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647).optional() }).strict(),
  'exam.approaching': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'exam.schedule_changed': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647).optional() }).strict(),
  'exam.cancelled': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647).optional() }).strict(),
  'exam.results_published': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647).optional() }).strict(),
  'exam.results_corrected': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
  'ranking.published': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647).optional() }).strict(),
  'reward.status_changed': z.object({ source: z.literal('system'), revision: z.number().int().min(0).max(2_147_483_647) }).strict(),
} as const;

export type AcademicCommunicationEventType = keyof typeof academicCommunicationEventSchemas;
export type AcademicCommunicationEvent = {
  [T in AcademicCommunicationEventType]: OutboxEvent & {
    event_type: T;
    event_version: 1;
    payload: z.infer<(typeof academicCommunicationEventSchemas)[T]>;
  }
}[AcademicCommunicationEventType];

export const ownerOperationalEventSchemas = {
  'website.publication_changed': z.object({ source: z.literal('system'), revision: z.number().int().positive().max(2_147_483_647) }).strict(),
  'communication.purchase_confirmed': z.object({ source: z.literal('system') }).strict(),
} as const;

export type OwnerOperationalEventType = keyof typeof ownerOperationalEventSchemas;
export type OwnerOperationalEvent = {
  [T in OwnerOperationalEventType]: OutboxEvent & {
    event_type: T;
    event_version: 1;
    payload: z.infer<(typeof ownerOperationalEventSchemas)[T]>;
  }
}[OwnerOperationalEventType];

export const outboxPublishResultSchema = z.object({
  event_id: z.uuid(),
  inserted: z.boolean(),
  event_status: z.enum(['pending', 'processing', 'processed', 'failed']),
}).strict();

export type OutboxPublishResult = z.infer<typeof outboxPublishResultSchema>;
