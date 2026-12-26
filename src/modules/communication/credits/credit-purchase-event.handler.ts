import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { getRazorpayConfig } from '../../../config/razorpay.js';
import { RazorpayClient } from './razorpay.client.js';
import { CommunicationHandlerRegistry } from '../worker/handler-registry.js';

const emptyPayload = z.object({ source: z.literal('system') }).strict();
// Generated Supabase types are synchronized after the migration is applied.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => adminDb() as any;

export function registerCreditPurchaseEventHandlers(registry: CommunicationHandlerRegistry): void {
  registry.register('platform.communication.credit_payment_event_received', 1, emptyPayload, async (outboxEvent, context) => {
    const { data: paymentEvent, error } = await db().from('communication_credit_payment_events').select('*').eq('id', outboxEvent.aggregate_id).maybeSingle();
    if (error || !paymentEvent) return { kind: 'retryable_failure', code: 'PAYMENT_EVENT_UNAVAILABLE' };
    if (paymentEvent.processed_at) return { kind: 'success' };
    const { error: markError } = await processPaymentEvent(paymentEvent, context.signal);
    if (markError) return { kind: 'retryable_failure', code: markError };
    const { data: acknowledged, error: updateError } = await db().rpc('service_mark_communication_credit_payment_event_processed', { p_event_id: paymentEvent.id });
    if (updateError || !acknowledged) return { kind: 'retryable_failure', code: 'PAYMENT_EVENT_ACK_FAILED' };
    return { kind: 'success' };
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function processPaymentEvent(event: any, signal: AbortSignal): Promise<{ error?: string }> {
  if (!event.purchase_id) return {};
  const config = getRazorpayConfig();
  if (!config || config.mode !== event.gateway_environment || `platform:${config.mode}` !== event.gateway_account_scope) return { error: 'RAZORPAY_CONFIGURATION_UNAVAILABLE' };
  const { data: purchase, error: purchaseError } = await db().from('communication_credit_purchases').select('*').eq('id', event.purchase_id).maybeSingle();
  if (purchaseError || !purchase) return { error: 'PURCHASE_UNAVAILABLE' };
  const client = new RazorpayClient(config);
  if (event.event_type.startsWith('refund.') || event.event_type.startsWith('payment.dispute.')) {
    const { error } = await db().rpc('service_record_communication_credit_purchase_exception', { p_purchase_id: purchase.id, p_payment_event_id: event.id });
    return error ? { error: 'FINANCIAL_EXCEPTION_RECORD_FAILED' } : {};
  }
  let payment = event.gateway_payment_id ? await client.fetchPayment(event.gateway_payment_id) : null;
  if (!payment && event.gateway_order_id) {
    const payments = await client.fetchPaymentsForOrder(event.gateway_order_id);
    payment = payments.find((item) => item.status === 'captured' || item.captured) ?? payments.find((item) => item.status === 'authorized') ?? payments[0] ?? null;
  }
  if (!payment) return { error: 'PROVIDER_PAYMENT_NOT_FOUND' };
  if (payment.order_id !== purchase.gateway_order_id || payment.amount !== purchase.payable_paise || payment.currency !== purchase.currency) {
    await db().rpc('service_mark_communication_credit_purchase', { p_purchase_id: purchase.id, p_purchase_status: 'financial_exception', p_payment_status: 'pending', p_reason: 'PROVIDER_PAYMENT_MISMATCH' });
    return {};
  }
  if (payment.status === 'captured' || payment.captured) {
    const metadata = { order_id: payment.order_id, amount_paise: String(payment.amount), currency: payment.currency, status: 'captured', verified_by: 'razorpay_webhook_worker' };
    const { error } = await db().rpc('service_complete_communication_credit_purchase', { p_purchase_id: purchase.id, p_payment_id: payment.id, p_is_test: config.mode === 'test', p_verified_metadata: metadata });
    return error ? { error: 'PURCHASE_FUNDING_FAILED' } : {};
  }
  const paymentStatus = payment.status === 'authorized' ? 'authorized' : payment.status === 'failed' ? 'failed' : 'pending';
  const { error } = await db().rpc('service_mark_communication_credit_purchase', {
    p_purchase_id: purchase.id, p_purchase_status: payment.status === 'failed' ? 'failed' : 'pending', p_payment_status: paymentStatus,
    p_reason: payment.status === 'failed' ? 'PAYMENT_FAILED' : payment.status === 'authorized' ? 'PAYMENT_AUTHORIZED_NOT_CAPTURED' : 'PAYMENT_NOT_CAPTURED',
  });
  if (signal.aborted) return { error: 'WORKER_ABORTED' };
  return error ? { error: 'PAYMENT_STATUS_UPDATE_FAILED' } : {};
}
