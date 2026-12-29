import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { externalChannelSchema, providerIdSchema } from '../providers/registry.js';
import { MANUAL_RECIPIENT_TYPES } from '../requests/contracts.js';

export const DELIVERY_STATUSES = [
  'queued', 'processing', 'deferred', 'retry_scheduled',
  'provider_accepted', 'delivered', 'failed', 'suppressed',
  'cancelled', 'uncertain',
] as const;

export const listDeliveriesQuerySchema = z.strictObject({
  request_id: z.uuid().optional(),
  channel: externalChannelSchema.optional(),
  provider: providerIdSchema.optional(),
  status: z.enum(DELIVERY_STATUSES).optional(),
  recipient_type: z.enum(MANUAL_RECIPIENT_TYPES).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const cancelDeliverySchema = z.strictObject({
  reason: z.string().trim().min(1).max(500).optional(),
});

// Explicitly exclude destination_snapshot & credentials from all API projections.
const DELIVERY_COLUMNS =
  'id,institute_id,request_id,request_recipient_id,announcement_id,recipient_type,student_id,member_id,guardian_slot,enquiry_id,channel,destination_masked,provider_config_id,provider,provider_ownership_model,sender_identity_id,template_id,template_approval_id,rendered_subject,is_simulated,status,reservation_status,next_attempt_at,attempt_count,max_attempts,provider_message_id,last_error_code,last_error_message,accepted_at,delivered_at,read_at,cancelled_at,cancelled_by_member_id,cancellation_reason,created_at,updated_at' as const;
const ATTEMPT_COLUMNS =
  'id,delivery_id,attempt_number,provider_config_id,provider,status,started_at,completed_at,request_correlation_id,provider_message_id,safe_response_meta,error_code,error_message,retryable,uncertain,next_retry_at,is_simulated' as const;

const dbError = () => new AppError(500, 'DELIVERY_DB_ERROR', 'Unable to access deliveries');

const withAccountingStatus = <T extends { provider_ownership_model: string; is_simulated: boolean; reservation_status: string | null }>(delivery: T) => ({
  ...delivery,
  accounting_reservation_status: delivery.provider_ownership_model === 'managed' && !delivery.is_simulated
    ? delivery.reservation_status ?? 'unreserved'
    : 'not_applicable',
});

export async function listDeliveries(
  instituteId: string,
  query: z.infer<typeof listDeliveriesQuerySchema>,
) {
  let req = adminDb().from('institute_notification_deliveries').select(DELIVERY_COLUMNS, { count: 'exact' })
    .eq('institute_id', instituteId);
  if (query.request_id) req = req.eq('request_id', query.request_id);
  if (query.channel) req = req.eq('channel', query.channel);
  if (query.provider) req = req.eq('provider', query.provider);
  if (query.status) req = req.eq('status', query.status);
  if (query.recipient_type) req = req.eq('recipient_type', query.recipient_type);
  if (query.from) req = req.gte('created_at', query.from);
  if (query.to) req = req.lte('created_at', query.to);
  const { data, error, count } = await req
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(query.offset, query.offset + query.limit - 1);
  if (error) throw dbError();
  return { deliveries: (data ?? []).map(withAccountingStatus), total: count ?? 0, limit: query.limit, offset: query.offset };
}

export async function getDeliveryById(instituteId: string, deliveryId: string) {
  const { data, error } = await adminDb().from('institute_notification_deliveries').select(DELIVERY_COLUMNS)
    .eq('institute_id', instituteId).eq('id', deliveryId).maybeSingle();
  if (error) throw dbError();
  if (!data) throw new AppError(404, 'NOT_FOUND', 'Delivery not found');
  return withAccountingStatus(data);
}

const PROVIDER_EVENT_COLUMNS = 'id,provider,channel,provider_config_id,provider_event_id,provider_message_id,provider_request_id,event_type,normalized_status,occurred_at,received_at,safe_payload,billing_evidence,processing_status,processing_attempt_count,last_error_code,processed_at,created_at' as const;

export async function listDeliveryProviderEvents(instituteId: string, deliveryId: string) {
  await getDeliveryById(instituteId, deliveryId);
  const { data, error } = await adminDb().from('communication_provider_events')
    .select(PROVIDER_EVENT_COLUMNS).eq('institute_id', instituteId).eq('delivery_id', deliveryId)
    .order('received_at', { ascending: false }).limit(100);
  if (error) throw dbError();
  return { events: data ?? [] };
}

export async function requestDeliveryReconciliation(instituteId: string, deliveryId: string, memberId: string, reason: string) {
  const delivery = await getDeliveryById(instituteId, deliveryId);
  if (delivery.status !== 'uncertain') throw new AppError(409, 'DELIVERY_RECONCILIATION_NOT_REQUIRED', 'Only uncertain deliveries can be reconciled');
  const { data, error } = await adminDb().rpc('service_requeue_provider_events_for_delivery', {
    p_institute_id: instituteId,
    p_delivery_id: deliveryId,
    p_actor_member_id: memberId,
    p_reason: reason,
  });
  if (error) {
    if (error.code === 'P0002') throw new AppError(404, 'NOT_FOUND', 'Delivery not found');
    if (error.code === '23514') throw new AppError(409, 'DELIVERY_RECONCILIATION_NOT_REQUIRED', 'Only uncertain deliveries can be reconciled');
    throw dbError();
  }
  return { delivery_id: deliveryId, queued_provider_events: typeof data === 'number' ? data : 0, status: 'reconciliation_requested' as const };
}

export async function listDeliveryAttempts(instituteId: string, deliveryId: string) {
  await getDeliveryById(instituteId, deliveryId);
  const { data, error } = await adminDb().from('communication_delivery_attempts').select(ATTEMPT_COLUMNS)
    .eq('institute_id', instituteId).eq('delivery_id', deliveryId)
    .order('attempt_number', { ascending: true });
  if (error) throw dbError();
  return { attempts: data ?? [] };
}

export async function getRequestDeliverySummary(instituteId: string, requestId: string) {
  const { data, error } = await adminDb().from('institute_notification_deliveries')
    .select('status')
    .eq('institute_id', instituteId)
    .eq('request_id', requestId);
  if (error) throw dbError();
  const counts: Record<string, number> = {};
  for (const row of data ?? []) counts[row.status] = (counts[row.status] ?? 0) + 1;
  return { total_deliveries: (data ?? []).length, by_status: counts };
}

export async function cancelDelivery(instituteId: string, memberId: string, deliveryId: string, reason?: string) {
  const { data, error } = await adminDb().rpc('service_cancel_delivery', {
    p_institute_id: instituteId,
    p_delivery_id: deliveryId,
    p_actor_member_id: memberId,
    p_reason: reason ?? null,
  });
  if (error) {
    if (error.message.includes('DELIVERY_NOT_FOUND') || error.code === 'P0002') throw new AppError(404, 'NOT_FOUND', 'Delivery not found');
    if (error.message.includes('DELIVERY_NOT_CANCELLABLE') || error.code === '23514') throw new AppError(409, 'DELIVERY_NOT_CANCELLABLE', 'Delivery can no longer be cancelled');
    if (error.code === '42501') throw new AppError(403, 'PERMISSION_DENIED', 'Not authorized to cancel delivery');
    throw dbError();
  }
  return data;
}

export async function manualRetryDelivery(instituteId: string, memberId: string, deliveryId: string) {
  const { data, error } = await adminDb().rpc('service_manual_retry_delivery', {
    p_institute_id: instituteId,
    p_delivery_id: deliveryId,
    p_actor_member_id: memberId,
  });
  if (error) {
    if (error.message.includes('DELIVERY_NOT_FOUND') || error.code === 'P0002') throw new AppError(404, 'NOT_FOUND', 'Delivery not found');
    if (error.message.includes('UNCERTAIN_DELIVERY_NOT_RETRYABLE')) throw new AppError(409, 'UNCERTAIN_DELIVERY_NOT_RETRYABLE', 'Uncertain deliveries require reconciliation before retry');
    if (error.message.includes('PERMANENT_FAILURE_NOT_RETRYABLE')) throw new AppError(409, 'PERMANENT_FAILURE_NOT_RETRYABLE', 'Permanent failures cannot be retried');
    if (error.message.includes('DELIVERY_NOT_RETRYABLE') || error.code === '23514') throw new AppError(409, 'DELIVERY_NOT_RETRYABLE', 'Only eligible failed deliveries can be retried');
    if (error.code === '42501') throw new AppError(403, 'PERMISSION_DENIED', 'Not authorized to retry delivery');
    throw dbError();
  }
  return data;
}
