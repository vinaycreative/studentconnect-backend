import { createHash, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { getCreditPurchasePolicy } from '../../../config/razorpay.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireInstituteAuthorization } from '../../../middleware/institute-authorization.middleware.js';
import { resolveCommunicationEntitlements } from '../pricing/entitlements.service.js';
import { calculatePurchaseAmounts, microPaiseToRazorpayPaise } from './money.js';
import { RazorpayClient, verifyCheckoutSignature } from './razorpay.client.js';

const createSchema = z.object({ credit_amount_micro_paise: z.string().regex(/^\d{1,18}$/) }).strict();
const verifySchema = z.object({ razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]+$/), razorpay_signature: z.string().regex(/^[a-fA-F0-9]{64}$/) }).strict();
const pageSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).max(1_000_000).default(0) }).strict();
const purchasePath = z.object({ purchaseId: z.uuid() });
const readAuth = requireInstituteAuthorization({ permissions: ['communication.credits.read'] });
const purchaseAuth = requireInstituteAuthorization({ permissions: ['communication.credits.purchase'] });
// Generated Supabase types are synchronized after the migration is applied.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => adminDb() as any;
const failDb = (error: { message?: string } | null): void => { if (error) throw new AppError(500, 'COMMUNICATION_PURCHASE_DATABASE_FAILED', 'Credit purchase could not be processed'); };

export const instituteCommunicationCreditPurchasesRouter = Router({ mergeParams: true });

instituteCommunicationCreditPurchasesRouter.post('/communication/credits/purchases', ...purchaseAuth, async (req, res) => {
  if (!req.instituteContext!.isOwner && req.instituteContext!.branchAccessType !== 'all') throw new AppError(403, 'PURCHASE_BRANCH_ACCESS_DENIED', 'Institute wide access is required to purchase communication credits');
  const input = createSchema.parse(req.body);
  const policy = getCreditPurchasePolicy();
  if (!policy) throw new AppError(503, 'CREDIT_PURCHASES_UNAVAILABLE', 'Communication credit purchases are not configured');
  const entitlements = await resolveCommunicationEntitlements(req.instituteContext!.instituteId);
  if (!entitlements.prepaid_credits_eligible) throw new AppError(403, 'PREPAID_CREDITS_NOT_ENTITLED', 'The current institute subscription does not include prepaid communication credits');
  const credit = BigInt(input.credit_amount_micro_paise);
  if (credit < policy.minimumCreditMicroPaise || credit > policy.maximumCreditMicroPaise) throw new AppError(422, 'PURCHASE_AMOUNT_OUTSIDE_POLICY', 'Credit purchase amount is outside configured limits');
  const amounts = calculatePurchaseAmounts(input.credit_amount_micro_paise, policy.taxRateBps);
  const taxPaise = amounts.taxMicroPaise === '0' ? 0 : microPaiseToRazorpayPaise(amounts.taxMicroPaise);
  const creditPaise = microPaiseToRazorpayPaise(amounts.creditMicroPaise);
  const key = req.get('idempotency-key');
  if (!key || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(key)) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key header is required');
  const fingerprint = createHash('sha256').update(`${amounts.creditMicroPaise}|${amounts.taxMicroPaise}|${policy.taxPolicyVersion}|INR`).digest('hex');
  const receipt = `sc${randomUUID().replaceAll('-', '')}`.slice(0, 40);
  const { data, error } = await db().rpc('service_create_communication_credit_purchase', {
    p_institute_id: req.instituteContext!.instituteId, p_member_id: req.instituteContext!.memberId,
    p_environment: policy.config.mode, p_account_scope: `platform:${policy.config.mode}`,
    p_credit_micro_paise: amounts.creditMicroPaise, p_tax_micro_paise: amounts.taxMicroPaise, p_fee_micro_paise: '0',
    p_credit_paise: creditPaise, p_tax_paise: taxPaise, p_fee_paise: 0,
    p_idempotency_key: key, p_fingerprint: fingerprint, p_receipt: receipt,
  });
  if (error) {
    if (error.message?.includes('IDEMPOTENCY_CONFLICT')) throw new AppError(409, 'PURCHASE_IDEMPOTENCY_CONFLICT', 'This idempotency key was already used for a different purchase amount');
    failDb(error);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const purchase = data as any;
  if (!purchase) throw new AppError(500, 'COMMUNICATION_PURCHASE_DATABASE_FAILED', 'Credit purchase could not be created');
  if (purchase.gateway_order_id) {
    return res.status(200).json({ data: checkoutResponse(purchase, policy.config.keyId) });
  }
  if (purchase.purchase_status === 'reconciliation_required') {
    return res.status(202).json({ data: { id: purchase.id, purchase_reference: purchase.purchase_reference, purchase_status: 'reconciliation_required' } });
  }
  const { data: claimed, error: claimError } = await db().rpc('service_claim_communication_credit_order_creation', { p_purchase_id: purchase.id });
  failDb(claimError);
  if (!claimed) return res.status(202).json({ data: { id: purchase.id, purchase_reference: purchase.purchase_reference, purchase_status: 'order_creating' } });
  const client = new RazorpayClient(policy.config);
  try {
    const order = await client.createOrder({ amount: purchase.payable_paise, currency: 'INR', receipt: purchase.provider_receipt, notes: { purpose: 'communication_credit_purchase', purchase_id: purchase.id } });
    if (order.amount !== purchase.payable_paise || order.currency !== 'INR' || order.receipt !== purchase.provider_receipt) throw new Error('RAZORPAY_ORDER_RESPONSE_MISMATCH');
    const attached = await db().rpc('service_attach_communication_credit_order', { p_purchase_id: purchase.id, p_order_id: order.id });
    if (attached.error) throw new Error('LOCAL_ORDER_PERSIST_FAILED');
    return res.status(201).json({ data: checkoutResponse(attached.data, policy.config.keyId) });
  } catch {
    await db().rpc('service_mark_communication_credit_purchase', { p_purchase_id: purchase.id, p_purchase_status: 'reconciliation_required', p_payment_status: 'pending', p_reason: 'ORDER_CREATE_OR_PERSISTENCE_UNCERTAIN' });
    throw new AppError(503, 'PURCHASE_RECONCILIATION_REQUIRED', 'Payment order creation needs reconciliation; retry using the same Idempotency-Key');
  }
});

instituteCommunicationCreditPurchasesRouter.get('/communication/credits/purchases', ...readAuth, async (req, res) => {
  const { limit, offset } = pageSchema.parse(req.query);
  const { data, error } = await db().from('communication_credit_purchases').select('id,purchase_reference,requested_credit_micro_paise,tax_micro_paise,fee_micro_paise,payable_micro_paise,currency,gateway_environment,gateway_order_id,gateway_payment_id,purchase_status,payment_status,funding_status,created_at,credit_funded_at', { count: 'exact' }).eq('institute_id', req.instituteContext!.instituteId).order('created_at', { ascending: false }).range(offset, offset + limit - 1);
  failDb(error); res.json({ data: data ?? [], limit, offset });
});

instituteCommunicationCreditPurchasesRouter.get('/communication/credits/purchases/:purchaseId', ...readAuth, async (req, res) => {
  const { purchaseId } = purchasePath.parse(req.params);
  const purchase = await loadPurchase(purchaseId, req.instituteContext!.instituteId);
  res.json({ data: purchase });
});

instituteCommunicationCreditPurchasesRouter.post('/communication/credits/purchases/:purchaseId/verify', ...purchaseAuth, async (req, res) => {
  const { purchaseId } = purchasePath.parse(req.params); const input = verifySchema.parse(req.body);
  const purchase = await loadPurchase(purchaseId, req.instituteContext!.instituteId);
  const policy = getCreditPurchasePolicy(); if (!policy || purchase.gateway_environment !== policy.config.mode) throw new AppError(503, 'CREDIT_PURCHASES_UNAVAILABLE', 'The configured payment environment does not match this purchase');
  if (!purchase.gateway_order_id) throw new AppError(409, 'PURCHASE_ORDER_NOT_READY', 'Payment order is not available yet');
  if (!verifyCheckoutSignature(purchase.gateway_order_id, input.razorpay_payment_id, input.razorpay_signature, policy.config.keySecret)) throw new AppError(401, 'PAYMENT_SIGNATURE_INVALID', 'Payment signature verification failed');
  const payment = await new RazorpayClient(policy.config).fetchPayment(input.razorpay_payment_id);
  const completed = await verifyAndFund(purchase, payment);
  res.json({ data: completed });
});

instituteCommunicationCreditPurchasesRouter.post('/communication/credits/purchases/:purchaseId/reconcile', ...purchaseAuth, async (req, res) => {
  const { purchaseId } = purchasePath.parse(req.params); const purchase = await loadPurchase(purchaseId, req.instituteContext!.instituteId);
  const policy = getCreditPurchasePolicy(); if (!policy || purchase.gateway_environment !== policy.config.mode) throw new AppError(503, 'CREDIT_PURCHASES_UNAVAILABLE', 'The configured payment environment does not match this purchase');
  if (purchase.funding_status === 'funded' || purchase.purchase_status === 'financial_exception') return res.json({ data: purchase });
  const { data: reconciliationClaimed, error: reconciliationClaimError } = await db().rpc('service_claim_communication_credit_purchase_reconciliation', { p_purchase_id: purchase.id });
  failDb(reconciliationClaimError);
  if (!reconciliationClaimed) return res.status(202).json({ data: { id: purchase.id, purchase_status: 'financial_exception', reason: 'RECONCILIATION_ATTEMPT_LIMIT_REACHED' } });
  const client = new RazorpayClient(policy.config); let orderId = purchase.gateway_order_id as string | null;
  if (!orderId) {
    const candidates = await client.fetchOrdersByReceipt(purchase.provider_receipt);
    const matches = candidates.filter((o) => o.receipt === purchase.provider_receipt && o.amount === purchase.payable_paise && o.currency === purchase.currency);
    if (matches.length !== 1) {
      await markPurchase(purchase.id, 'reconciliation_required', 'pending', matches.length ? 'AMBIGUOUS_PROVIDER_ORDER' : 'PROVIDER_ORDER_NOT_FOUND');
      return res.status(202).json({ data: { id: purchase.id, purchase_status: 'reconciliation_required' } });
    }
    orderId = matches[0]!.id;
    const { error } = await db().rpc('service_attach_communication_credit_order', { p_purchase_id: purchase.id, p_order_id: orderId }); failDb(error);
  }
  const payments = await client.fetchPaymentsForOrder(orderId!);
  const captured = payments.find((payment) => payment.status === 'captured' || payment.captured);
  if (captured) return res.json({ data: await verifyAndFund(purchase, captured) });
  const authorized = payments.some((payment) => payment.status === 'authorized');
  await markPurchase(purchase.id, authorized ? 'pending' : 'reconciliation_required', authorized ? 'authorized' : 'pending', authorized ? 'PAYMENT_AUTHORIZED_NOT_CAPTURED' : 'NO_CAPTURED_PAYMENT_FOUND');
  res.status(202).json({ data: { id: purchase.id, purchase_status: authorized ? 'pending' : 'reconciliation_required' } });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadPurchase(id: string, instituteId: string): Promise<any> {
  const { data, error } = await db().from('communication_credit_purchases').select('*').eq('id', id).eq('institute_id', instituteId).maybeSingle();
  failDb(error); if (!data) throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Credit purchase was not found'); return data;
}
async function markPurchase(id: string, status: string, paymentStatus: string, reason: string) {
  const { error } = await db().rpc('service_mark_communication_credit_purchase', { p_purchase_id: id, p_purchase_status: status, p_payment_status: paymentStatus, p_reason: reason }); failDb(error);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function verifyAndFund(purchase: any, payment: { id: string; order_id: string | null; amount: number; currency: string; status: string; captured: boolean }) {
  const policy = getCreditPurchasePolicy(); if (!policy) throw new AppError(503, 'CREDIT_PURCHASES_UNAVAILABLE', 'Communication credit purchases are not configured');
  if (payment.order_id !== purchase.gateway_order_id || payment.amount !== purchase.payable_paise || payment.currency !== purchase.currency) throw new AppError(409, 'PAYMENT_DETAILS_MISMATCH', 'Provider payment does not match this purchase');
  if (payment.status !== 'captured' && !payment.captured) {
    await markPurchase(purchase.id, 'pending', payment.status === 'authorized' ? 'authorized' : 'pending', payment.status === 'failed' ? 'PAYMENT_FAILED' : 'PAYMENT_NOT_CAPTURED');
    if (payment.status === 'failed') throw new AppError(409, 'PAYMENT_NOT_CAPTURED', 'Only captured payments fund communication credits');
    return { id: purchase.id, purchase_status: 'pending', payment_status: payment.status, funding_status: 'not_funded' };
  }
  const metadata = { order_id: payment.order_id, amount_paise: String(payment.amount), currency: payment.currency, status: 'captured', tax_policy_version: policy.taxPolicyVersion };
  const { data, error } = await db().rpc('service_complete_communication_credit_purchase', { p_purchase_id: purchase.id, p_payment_id: payment.id, p_is_test: policy.config.mode === 'test', p_verified_metadata: metadata });
  if (error) throw new AppError(409, 'PURCHASE_FUNDING_FAILED', 'Captured payment could not be funded and requires reconciliation');
  return data;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function checkoutResponse(purchase: any, keyId: string) {
  return { id: purchase.id, purchase_reference: purchase.purchase_reference, razorpay_order_id: purchase.gateway_order_id, razorpay_key_id: keyId, amount: purchase.payable_paise, currency: purchase.currency, credit_amount_micro_paise: String(purchase.requested_credit_micro_paise), purchase_status: purchase.purchase_status };
}
