import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { ClaimedOutboxEvent } from '../worker/types.js';
import { evaluateCommunicationEligibility } from '../settings/eligibility.service.js';
import { loadSettings } from '../settings/settings.service.js';
import { submitCommunicationRequest } from '../requests/requests.service.js';

const OCCURRENCE_PREFIX = 'fee_reminder:';

export type FeeReminderEmailPreparation =
  | { status: 'prepared'; request_id: string }
  | { status: 'blocked'; reason: string };

/**
 * Prepare one opt-in fee reminder through the same request, template, provider,
 * delivery-generation and accounting path used by manual managed email.
 * Request creation is keyed by the existing reminder occurrence identity.
 */
export async function prepareFeeReminderEmail(event: ClaimedOutboxEvent): Promise<FeeReminderEmailPreparation> {
  if (event.event_type !== 'fees.installment_reminder_due' || !event.institute_id
    || event.aggregate_type !== 'student_fee_installment') return { status: 'blocked', reason: 'EVENT_UNSUPPORTED' };
  if (!event.idempotency_key.startsWith(OCCURRENCE_PREFIX)) return { status: 'blocked', reason: 'OCCURRENCE_IDENTITY_INVALID' };
  const occurrenceKey = event.idempotency_key.slice(OCCURRENCE_PREFIX.length);
  if (!occurrenceKey) return { status: 'blocked', reason: 'OCCURRENCE_IDENTITY_INVALID' };

  const db = adminDb();
  const { data: occurrence, error: occurrenceError } = await db.from('communication_reminder_occurrences')
    .select('reminder_category,resource_id,deadline_revision,interval_key,status')
    .eq('institute_id', event.institute_id).eq('occurrence_key', occurrenceKey)
    .eq('resource_id', event.aggregate_id).maybeSingle();
  if (occurrenceError) throw new AppError(500, 'FEE_REMINDER_CONTEXT_UNAVAILABLE', 'Unable to load fee reminder occurrence');
  if (!occurrence || !['queued', 'dispatched'].includes(occurrence.status)
    || !['fee_upcoming', 'fee_overdue'].includes(occurrence.reminder_category)) {
    return { status: 'blocked', reason: 'REMINDER_OCCURRENCE_UNAVAILABLE' };
  }

  const settings = await loadSettings(event.institute_id);
  const eventPolicy = settings?.policy.events['fees.installment_reminder_due'];
  if (!eventPolicy?.enabled || !eventPolicy.channels.includes('email') || !eventPolicy.recipients.includes('student')) {
    return { status: 'blocked', reason: 'EVENT_EMAIL_POLICY_DISABLED' };
  }

  const { data: relevant, error: revalidateError } = await db.rpc('service_revalidate_fee_installment_reminder' as never, {
    p_institute_id: event.institute_id,
    p_installment_id: event.aggregate_id,
    p_category: occurrence.reminder_category,
    p_deadline_revision: occurrence.deadline_revision,
    p_interval_key: occurrence.interval_key,
  } as never);
  if (revalidateError) throw new AppError(500, 'FEE_REMINDER_REVALIDATION_FAILED', 'Unable to revalidate fee reminder');
  const relevance = relevant as unknown as { relevant?: boolean; reason_code?: string | null } | null;
  if (!relevance?.relevant) return { status: 'blocked', reason: relevance?.reason_code ?? 'REMINDER_NOT_RELEVANT' };

  const { data: installment, error: installmentError } = await db.from('student_fee_installments')
    .select('fee_agreement_id').eq('institute_id', event.institute_id).eq('id', event.aggregate_id).maybeSingle();
  if (installmentError) throw new AppError(500, 'FEE_REMINDER_CONTEXT_UNAVAILABLE', 'Unable to resolve fee installment');
  if (!installment) return { status: 'blocked', reason: 'INSTALLMENT_UNAVAILABLE' };
  const { data: agreement, error: agreementError } = await db.from('student_fee_agreements')
    .select('enrollment_id').eq('institute_id', event.institute_id).eq('id', installment.fee_agreement_id).maybeSingle();
  if (agreementError) throw new AppError(500, 'FEE_REMINDER_CONTEXT_UNAVAILABLE', 'Unable to resolve fee agreement');
  if (!agreement) return { status: 'blocked', reason: 'AGREEMENT_UNAVAILABLE' };
  const { data: enrollment, error: enrollmentError } = await db.from('student_enrollments')
    .select('student_id').eq('institute_id', event.institute_id).eq('id', agreement.enrollment_id).maybeSingle();
  if (enrollmentError) throw new AppError(500, 'FEE_REMINDER_CONTEXT_UNAVAILABLE', 'Unable to resolve fee recipient');
  if (!enrollment?.student_id) return { status: 'blocked', reason: 'RECIPIENT_UNAVAILABLE' };

  const eligibility = await evaluateCommunicationEligibility({
    institute_id: event.institute_id,
    recipient_id: enrollment.student_id,
    recipient_type: 'student',
    channel: 'email',
    purpose: { event: 'fees.installment_reminder_due' },
  });
  if (eligibility.status !== 'eligible') {
    return { status: 'blocked', reason: eligibility.status === 'invalid' ? eligibility.reason : eligibility.reason };
  }

  const { data: institute, error: instituteError } = await db.from('institutes')
    .select('owner_member_id').eq('id', event.institute_id).maybeSingle();
  if (instituteError) throw new AppError(500, 'FEE_REMINDER_CONTEXT_UNAVAILABLE', 'Unable to resolve institute communication actor');
  if (!institute?.owner_member_id) return { status: 'blocked', reason: 'INSTITUTE_OWNER_UNAVAILABLE' };

  try {
    const result = await submitCommunicationRequest({
      instituteId: event.institute_id,
      memberId: institute.owner_member_id,
      isOwner: true,
      branchAccessType: 'all',
      accessibleBranchIds: [],
      canReadEnquiries: false,
      permissions: [],
    }, {
      request_type: 'individual',
      category: 'fees',
      channels: ['email'],
      recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: enrollment.student_id }],
      source_reference: { resource_type: 'fee_installment', resource_id: event.aggregate_id },
      composition: { mode: 'template', template_key: 'fees.installment_reminder_due', language: 'en', variables: {} },
      attachments: [],
      idempotency_key: `auto:fees.installment_reminder_due:${occurrenceKey}`,
      simulate_external: false,
      allow_partial_channels: false,
    }, {
      event_type: 'fees.installment_reminder_due',
      event_id: event.id,
      occurrence_key: occurrenceKey,
      reminder_category: occurrence.reminder_category as 'fee_upcoming' | 'fee_overdue',
      resource_id: event.aggregate_id,
      deadline_revision: occurrence.deadline_revision,
      interval_key: occurrence.interval_key,
    });
    if (result.external_preparation.status !== 'prepared') {
      return { status: 'blocked', reason: result.external_preparation.reason ?? 'EMAIL_PREPARATION_BLOCKED' };
    }
    return { status: 'prepared', request_id: result.request_id };
  } catch (error) {
    if (error instanceof AppError && error.status < 500) return { status: 'blocked', reason: error.code };
    throw error;
  }
}
