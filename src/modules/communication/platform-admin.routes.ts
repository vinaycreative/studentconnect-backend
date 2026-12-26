import { Router } from 'express';
import { z } from 'zod';
import { adminDb } from '../../config/db.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/error.middleware.js';
import { requirePlatformAuth } from '../../middleware/platform-auth.middleware.js';
import { requirePlatformPermission } from '../../middleware/platform-rbac.middleware.js';
import { getCommunicationCreditBalance, getCommunicationCreditLedger } from './accounting/accounting.service.js';
import { getInstituteProviderConfigSafeForPlatform, listProviderConfigs, listProvidersQuerySchema } from './providers/providers.service.js';

const page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(1_000_000).default(0) });
const dateFilters = z.object({ from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() }).strict().refine((v) => !v.from || !v.to || Date.parse(v.to) > Date.parse(v.from), 'to must be later than from');
// Platform-only read projections span several service-owned tables.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => adminDb() as any;
const fail = () => new AppError(500, 'PLATFORM_COMMUNICATION_READ_FAILED', 'Platform communication data could not be loaded');
const purchaseColumns = 'id,institute_id,purchase_reference,requested_credit_micro_paise,requested_credit_paise,tax_paise,fee_paise,payable_paise,currency,gateway,gateway_environment,gateway_account_scope,gateway_order_id,gateway_payment_id,purchase_status,payment_status,funding_status,payment_verified_at,credit_funded_at,ledger_entry_id,reconciliation_reason,created_at,updated_at';
const deliveryColumns = 'id,institute_id,request_id,announcement_id,recipient_type,channel,destination_masked,provider_config_id,provider,provider_ownership_model,sender_identity_id,template_id,template_approval_id,is_simulated,status,next_attempt_at,attempt_count,max_attempts,provider_message_id,last_error_code,last_error_message,accepted_at,delivered_at,read_at,cancelled_at,cancellation_reason,created_at,updated_at';
const mapPurchase = (row: Record<string, unknown>) => ({
  ...row,
  requested_credit_micro_paise: String(row.requested_credit_micro_paise ?? '0'),
  requested_credit_paise: String(row.requested_credit_paise ?? '0'),
  tax_paise: String(row.tax_paise ?? '0'),
  fee_paise: String(row.fee_paise ?? '0'),
  payable_paise: String(row.payable_paise ?? '0'),
});

export const platformCommunicationAdminRouter = Router();
platformCommunicationAdminRouter.use(requirePlatformAuth);

platformCommunicationAdminRouter.get('/overview', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const input = dateFilters.parse(req.query);
  const to = input.to ?? new Date().toISOString();
  const from = input.from ?? new Date(Date.parse(to) - 30 * 24 * 60 * 60 * 1000).toISOString();
  if (Date.parse(to) - Date.parse(from) > 366 * 24 * 60 * 60 * 1000) throw new AppError(400, 'DATE_RANGE_TOO_LARGE', 'Overview date range cannot exceed 366 days');
  const { data, error } = await db().rpc('service_platform_communication_overview', { p_from: from, p_to: to });
  if (error) throw fail();
  res.json({ data });
});

platformCommunicationAdminRouter.get('/requests', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const query = page.merge(dateFilters).extend({ institute_id: z.uuid().optional(), status: z.string().trim().min(1).max(32).optional(), channel: z.enum(['in_app','email','sms','whatsapp']).optional() }).strict().parse(req.query);
  let q = db().from('communication_requests').select('id,institute_id,request_type,category,composition_mode,status,channels,scheduled_at,executed_at,deferred_until,recipient_count,student_count,member_count,guardian_count,eligible_in_app_count,deferred_count,suppressed_count,invalid_count,processed_count,failed_count,external_simulation_only,submitted_at,published_at,cancelled_at,created_at,updated_at', { count: 'exact' }).order('created_at', { ascending: false }).range(query.offset, query.offset + query.limit - 1);
  if (query.institute_id) q = q.eq('institute_id', query.institute_id);
  if (query.status) q = q.eq('status', query.status);
  if (query.from) q = q.gte('created_at', query.from);
  if (query.to) q = q.lt('created_at', query.to);
  if (query.channel) q = q.contains('channels', [query.channel]);
  const { data, count, error } = await q;
  if (error) throw fail();
  res.json({ data: data ?? [], pagination: { limit: query.limit, offset: query.offset, total: count ?? 0 } });
});

platformCommunicationAdminRouter.get('/usage', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const query = page.merge(dateFilters).extend({ institute_id: z.uuid().optional(), channel: z.enum(['email','sms','whatsapp']).optional() }).strict().parse(req.query);
  let q = db().from('communication_usage_periods').select('id,institute_id,channel,period_start,period_end,timezone_snapshot,subscription_id,plan_version_id,included_allowance_limit,reserved_units,consumed_units,is_test,created_at', { count: 'exact' }).eq('is_test', false).order('period_start', { ascending: false }).range(query.offset, query.offset + query.limit - 1);
  if (query.institute_id) q = q.eq('institute_id', query.institute_id);
  if (query.channel) q = q.eq('channel', query.channel);
  if (query.from) q = q.gte('period_start', query.from);
  if (query.to) q = q.lt('period_start', query.to);
  const { data, count, error } = await q;
  if (error) throw fail();
  const periods = (data ?? []).map((row: Record<string, unknown>) => {
    const limit = row.included_allowance_limit === null ? null : Number(row.included_allowance_limit ?? 0);
    const reserved = Number(row.reserved_units ?? 0);
    const consumed = Number(row.consumed_units ?? 0);
    return { ...row, remaining_units: limit === null ? null : Math.max(0, limit - reserved - consumed) };
  });
  res.json({ data: periods, pagination: { limit: query.limit, offset: query.offset, total: count ?? 0 } });
});

platformCommunicationAdminRouter.get('/deliveries', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const query = page.merge(dateFilters).extend({ institute_id: z.uuid().optional(), channel: z.enum(['email','sms','whatsapp']).optional(), provider: z.enum(['resend','smtp','ses','msg91','meta_cloud']).optional(), provider_ownership_model: z.enum(['managed','institute']).optional(), status: z.enum(['queued','processing','deferred','retry_scheduled','provider_accepted','delivered','failed','suppressed','cancelled','uncertain']).optional(), is_simulated: z.coerce.boolean().optional() }).strict().parse(req.query);
  let q = db().from('institute_notification_deliveries').select(deliveryColumns, { count: 'exact' }).order('created_at', { ascending: false }).range(query.offset, query.offset + query.limit - 1);
  if (query.institute_id) q = q.eq('institute_id', query.institute_id);
  if (query.channel) q = q.eq('channel', query.channel);
  if (query.provider) q = q.eq('provider', query.provider);
  if (query.provider_ownership_model) q = q.eq('provider_ownership_model', query.provider_ownership_model);
  if (query.status) q = q.eq('status', query.status);
  if (query.is_simulated !== undefined) q = q.eq('is_simulated', query.is_simulated);
  if (query.from) q = q.gte('created_at', query.from);
  if (query.to) q = q.lt('created_at', query.to);
  const { data, count, error } = await q;
  if (error) throw fail();
  res.json({ data: data ?? [], pagination: { limit: query.limit, offset: query.offset, total: count ?? 0 } });
});

platformCommunicationAdminRouter.get('/deliveries/:deliveryId', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const { data, error } = await db().from('institute_notification_deliveries').select(deliveryColumns).eq('id', z.uuid().parse(req.params.deliveryId)).maybeSingle();
  if (error) throw fail();
  if (!data) throw new AppError(404, 'NOT_FOUND', 'Delivery was not found');
  res.json({ data });
});

platformCommunicationAdminRouter.get('/deliveries/:deliveryId/attempts', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const id = z.uuid().parse(req.params.deliveryId);
  const { data, error } = await db().from('communication_delivery_attempts').select('id,delivery_id,attempt_number,provider_config_id,provider,status,started_at,completed_at,request_correlation_id,provider_message_id,safe_response_meta,error_code,error_message,retryable,uncertain,next_retry_at,is_simulated').eq('delivery_id', id).order('attempt_number', { ascending: true }).limit(100);
  if (error) throw fail();
  res.json({ data: data ?? [] });
});

platformCommunicationAdminRouter.get('/deliveries/:deliveryId/provider-events', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const id = z.uuid().parse(req.params.deliveryId);
  const { data, error } = await db().from('communication_provider_events').select('id,provider,event_type,normalized_status,provider_message_id,provider_request_id,received_at,occurred_at,processing_status,processed_at,last_error_code').eq('delivery_id', id).order('received_at', { ascending: false }).limit(100);
  if (error) throw fail();
  res.json({ data: data ?? [] });
});

platformCommunicationAdminRouter.get('/purchases', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const query = page.merge(dateFilters).extend({ institute_id: z.uuid().optional(), purchase_status: z.string().trim().min(1).max(32).optional(), payment_status: z.string().trim().min(1).max(32).optional(), funding_status: z.enum(['not_funded','funded']).optional() }).strict().parse(req.query);
  let q = db().from('communication_credit_purchases').select(purchaseColumns, { count: 'exact' }).order('created_at', { ascending: false }).range(query.offset, query.offset + query.limit - 1);
  if (query.institute_id) q = q.eq('institute_id', query.institute_id);
  if (query.purchase_status) q = q.eq('purchase_status', query.purchase_status);
  if (query.payment_status) q = q.eq('payment_status', query.payment_status);
  if (query.funding_status) q = q.eq('funding_status', query.funding_status);
  if (query.from) q = q.gte('created_at', query.from);
  if (query.to) q = q.lt('created_at', query.to);
  const { data, count, error } = await q;
  if (error) throw fail();
  res.json({ data: (data ?? []).map(mapPurchase), pagination: { limit: query.limit, offset: query.offset, total: count ?? 0 } });
});

platformCommunicationAdminRouter.get('/purchases/:purchaseId', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const id = z.uuid().parse(req.params.purchaseId);
  const [{ data: purchase, error: purchaseError }, { data: events, error: eventsError }] = await Promise.all([
    db().from('communication_credit_purchases').select(purchaseColumns).eq('id', id).maybeSingle(),
    db().from('communication_credit_payment_events').select('id,gateway_environment,event_type,gateway_event_id,gateway_order_id,gateway_payment_id,safe_evidence,received_at,processed_at').eq('purchase_id', id).order('received_at', { ascending: false }).limit(20),
  ]);
  if (purchaseError || eventsError) throw fail();
  if (!purchase) throw new AppError(404, 'NOT_FOUND', 'Communication credit purchase was not found');
  res.json({ data: { purchase: mapPurchase(purchase), payment_events: events ?? [] } });
});

platformCommunicationAdminRouter.get('/operational-alerts', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const query = page.merge(dateFilters).extend({ institute_id: z.uuid().optional(), status: z.enum(['pending','processing','processed','failed']).optional() }).strict().parse(req.query);
  const types = ['communication.delivery_terminal_failure','communication.credits_low','communication.credits_depleted','communication.provider_config_status_changed','platform.communication.provider_event_received','platform.communication.credit_payment_event_received'] as const;
  let q = db().from('shared_outbox_events').select('id,institute_id,event_type,aggregate_type,aggregate_id,event_version,status,attempt_count,available_at,processed_at,created_at,last_error', { count: 'exact' }).in('event_type', [...types]).order('created_at', { ascending: false }).range(query.offset, query.offset + query.limit - 1);
  if (query.institute_id) q = q.eq('institute_id', query.institute_id);
  if (query.status) q = q.eq('status', query.status);
  if (query.from) q = q.gte('created_at', query.from);
  if (query.to) q = q.lt('created_at', query.to);
  const { data, count, error } = await q;
  if (error) throw fail();
  res.json({ data: data ?? [], pagination: { limit: query.limit, offset: query.offset, total: count ?? 0 } });
});

platformCommunicationAdminRouter.get('/institutes/:instituteId/credits/balance', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const balance = await getCommunicationCreditBalance(z.uuid().parse(req.params.instituteId));
  res.json({ data: balance });
});

platformCommunicationAdminRouter.get('/institutes/:instituteId/providers', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const instituteId = z.uuid().parse(req.params.instituteId);
  const query = listProvidersQuerySchema.parse(req.query);
  const data = await listProviderConfigs({ ownershipModel: 'institute', instituteId }, query);
  res.json({ data });
});

platformCommunicationAdminRouter.get('/institutes/:instituteId/providers/:providerConfigId', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const data = await getInstituteProviderConfigSafeForPlatform(
    z.uuid().parse(req.params.instituteId),
    z.uuid().parse(req.params.providerConfigId),
  );
  res.json({ data });
});

platformCommunicationAdminRouter.get('/institutes/:instituteId/credits/ledger', requirePlatformPermission('communication.platform.read'), async (req, res) => {
  const query = page.merge(dateFilters).extend({ type: z.enum(['verified_funding','verified_test_purchase','reservation','settlement','release','adjustment','compensating_adjustment']).optional() }).strict().parse(req.query);
  const ledger = await getCommunicationCreditLedger(z.uuid().parse(req.params.instituteId), query);
  res.json({ data: ledger });
});

const adjustmentSchema = z.object({
  adjustment_type: z.enum(['promotional_credit_grant','goodwill_credit_grant','accounting_correction','authorized_credit_deduction','compensating_adjustment']),
  direction: z.enum(['grant','deduction']),
  amount_micro_paise: z.string().regex(/^[1-9][0-9]{0,15}$/).refine((value) => BigInt(value) <= 9_007_199_254_740_991n, 'amount exceeds the supported exact range'),
  reason: z.string().trim().min(10).max(500),
  evidence_reference: z.string().trim().min(1).max(500),
  is_test: z.boolean().default(false),
  related_entry_id: z.uuid().optional(),
}).strict();

platformCommunicationAdminRouter.post('/institutes/:instituteId/credits/adjustments', requirePlatformPermission('communication.credits.adjust'), async (req, res) => {
  const input = adjustmentSchema.parse(req.body ?? {});
  const idempotencyKey = req.get('idempotency-key');
  if (!idempotencyKey || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(idempotencyKey)) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key header is required');
  if (input.is_test && env.NODE_ENV === 'production') throw new AppError(403, 'TEST_ADJUSTMENT_FORBIDDEN', 'Test accounting adjustments are unavailable in production');
  if ((input.adjustment_type === 'compensating_adjustment') !== Boolean(input.related_entry_id)) throw new AppError(400, 'ADJUSTMENT_REFERENCE_INVALID', 'A compensating adjustment requires a related ledger entry');
  const { data, error } = await db().rpc('service_apply_communication_credit_adjustment', {
    p_institute_id: z.uuid().parse(req.params.instituteId), p_actor_platform_auth_id: req.platformAuth!.authId,
    p_adjustment_type: input.adjustment_type, p_direction: input.direction, p_amount_micro_paise: Number(input.amount_micro_paise),
    p_reason: input.reason, p_evidence_reference: input.evidence_reference, p_idempotency_key: idempotencyKey,
    p_is_test: input.is_test, p_related_entry_id: input.related_entry_id ?? null,
  });
  if (error?.message?.includes('IDEMPOTENCY_CONFLICT')) throw new AppError(409, 'ADJUSTMENT_IDEMPOTENCY_CONFLICT', 'Idempotency key was used for a different adjustment');
  if (error?.message?.includes('BALANCE_INSUFFICIENT')) throw new AppError(409, 'CREDIT_BALANCE_INSUFFICIENT', 'Available communication credits are insufficient for this deduction');
  if (error?.message?.includes('COMPENSATION_INVALID')) throw new AppError(409, 'COMPENSATION_INVALID', 'The referenced ledger entry cannot be compensated');
  if (error) throw fail();
  const result = data as { entry: Record<string, unknown>; inserted: boolean; available_balance_micro_paise?: string | number; reserved_balance_micro_paise?: string | number };
  const entry = {
    ...result.entry,
    amount_micro_paise: String(result.entry.amount_micro_paise ?? '0'),
    available_balance_delta_micro_paise: String(result.entry.available_balance_delta_micro_paise ?? '0'),
    reserved_balance_delta_micro_paise: String(result.entry.reserved_balance_delta_micro_paise ?? '0'),
  };
  res.status(result.inserted ? 201 : 200).json({ data: {
    entry,
    inserted: result.inserted,
    ...(result.available_balance_micro_paise === undefined ? {} : { available_balance_micro_paise: String(result.available_balance_micro_paise) }),
    ...(result.reserved_balance_micro_paise === undefined ? {} : { reserved_balance_micro_paise: String(result.reserved_balance_micro_paise) }),
  } });
});
