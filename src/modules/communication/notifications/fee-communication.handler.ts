import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { CommunicationHandlerRegistry } from '../worker/handler-registry.js';
import type { ClaimedOutboxEvent, HandlerContext, HandlerOutcome } from '../worker/types.js';
import { prepareFeeReminderEmail } from '../reminders/fee-installment-email.js';
import { logger } from '../../../shared/logger.js';

const apiPayload = z.object({ source: z.literal('api') }).strict();
const apiRevisionPayload = z.object({ source: z.literal('api'), revision: z.number().int().min(0).max(2_147_483_647) }).strict();
const reminderPayload = z.object({ source: z.literal('system') }).strict();

export function registerFeeCommunicationHandlers(registry: CommunicationHandlerRegistry): void {
  const execute = async (event: ClaimedOutboxEvent, context: HandlerContext): Promise<HandlerOutcome> => {
    if (event.event_type === 'fees.installment_reminder_due') {
      const email = await prepareFeeReminderEmail(event);
      if (email.status === 'blocked') {
        logger.info({ instituteId: event.institute_id, eventId: event.id, reason: email.reason }, 'Automatic fee reminder email not prepared');
      }
    }
    const { data, error } = await adminDb().rpc('service_handle_fee_communication_event', {
      p_event_id: event.id,
      p_worker_id: context.workerId,
      p_fencing_token: event.fencing_token,
    }).abortSignal(context.signal);
    if (error) throw new Error(`Fee communication handler failed (${error.code ?? 'DB_ERROR'})`);
    return data ? { kind: 'completed_atomically' as const } : { kind: 'retryable_failure' as const, code: 'STALE_EVENT_LEASE' };
  };

  for (const eventType of [
    'fees.agreement_available',
    'fees.payment_confirmed',
    'fees.receipt_available',
    'fees.adjustment_applied',
    'fees.refund_processed',
  ] as const) registry.register(eventType, 1, apiPayload, execute);

  registry.register('fees.installment_due_date_changed', 1, apiRevisionPayload, execute);
  registry.register('fees.installment_reminder_due', 1, reminderPayload, execute);
}
