import { Router, type Request, type Response } from 'express';
import express from 'express';
import { z } from 'zod';
import { AppError } from '../../../middleware/error.middleware.js';
import { adminDb } from '../../../config/db.js';
import { getRazorpayConfig } from '../../../config/razorpay.js';
import { verifyRazorpayWebhookSignature } from '../credits/razorpay.client.js';
import type { ExternalChannel, ProviderId } from '../providers/registry.js';
import {
  loadWebhookConfig, normalizeMetaWebhook, normalizeMsg91SmsWebhook, normalizeMsg91WhatsAppWebhook,
  normalizeResendEvent, parseRawJson, persistVerifiedProviderEvents, safeSecretEqual,
  validateMetaAccount, validateProviderSender, verifyMetaChallenge, verifyMetaSignature, verifyResendSignature,
} from './provider-webhooks.service.js';

export const providerWebhooksRouter = Router();
const configId = z.uuid();
const rawJsonBody = express.raw({ type: 'application/json', limit: '256kb' });

const razorpayPaymentEvents = new Set(['payment.authorized','payment.captured','payment.failed','order.paid','refund.created','refund.processed','refund.failed','payment.dispute.created','payment.dispute.won','payment.dispute.lost','payment.dispute.closed']);
providerWebhooksRouter.post('/payments/razorpay', rawJsonBody, async (req, res) => {
  const raw = rawBody(req);
  const config = getRazorpayConfig();
  if (!config || !verifyRazorpayWebhookSignature(raw, req.get('x-razorpay-signature'), config.webhookSecret)) {
    throw new AppError(401, 'WEBHOOK_AUTHENTICATION_FAILED', 'Webhook authentication failed');
  }
  const eventId = req.get('x-razorpay-event-id');
  if (!eventId || eventId.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(eventId)) throw new AppError(400, 'WEBHOOK_EVENT_ID_INVALID', 'Webhook event identifier is invalid');
  const payload = parseRawJson(raw);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Webhook payload is invalid');
  const payloadRecord = payload as Record<string, unknown>;
  const eventType = typeof payloadRecord.event === 'string' ? payloadRecord.event : '';
  if (!razorpayPaymentEvents.has(eventType)) return res.status(200).json({ received: true, ignored: true });
  const content = payloadRecord.payload && typeof payloadRecord.payload === 'object' ? payloadRecord.payload as Record<string, unknown> : {};
  const paymentEntity = entity(content.payment);
  const orderEntity = entity(content.order);
  const refundEntity = entity(content.refund);
  const disputeEntity = entity(content.dispute);
  const paymentId = stringId(paymentEntity?.id) ?? stringId(refundEntity?.payment_id) ?? stringId(disputeEntity?.payment_id);
  const orderId = stringId(paymentEntity?.order_id) ?? stringId(orderEntity?.id);
  const amount = integer(paymentEntity?.amount) ?? integer(orderEntity?.amount) ?? integer(refundEntity?.amount);
  const currency = typeof paymentEntity?.currency === 'string' ? paymentEntity.currency : typeof orderEntity?.currency === 'string' ? orderEntity.currency : undefined;
  const safeEvidence = { amount_paise: amount ?? null, currency: currency ?? null, payment_id: paymentId ?? null, order_id: orderId ?? null, resource_id: stringId(refundEntity?.id) ?? stringId(disputeEntity?.id) ?? null };
  // Generated Supabase types are synchronized after the migration is applied.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (adminDb() as any).rpc('service_ingest_communication_credit_payment_event', {
    p_environment: config.mode, p_account_scope: `platform:${config.mode}`, p_event_id: eventId, p_event_type: eventType,
    p_order_id: orderId ?? null, p_payment_id: paymentId ?? null, p_safe_evidence: safeEvidence,
  });
  if (error) throw new AppError(503, 'WEBHOOK_PERSISTENCE_FAILED', 'Payment event could not be durably recorded');
  res.status(200).json({ received: true });
});
providerWebhooksRouter.all('/payments/razorpay', (req, res, next) => {
  if (req.method === 'POST') return next();
  res.status(405).setHeader('Allow', 'POST').end();
});

function entity(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const nested = record.entity;
  return nested && typeof nested === 'object' && !Array.isArray(nested) ? nested as Record<string, unknown> : record;
}
function stringId(value: unknown): string | undefined { return typeof value === 'string' && value.length <= 128 ? value : undefined; }
function integer(value: unknown): number | undefined { return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : undefined; }

function routeConfigId(req: Request): string {
  const parsed = configId.safeParse(req.params.providerConfigId);
  if (!parsed.success) throw new AppError(404, 'WEBHOOK_NOT_FOUND', 'Webhook endpoint is unavailable');
  return parsed.data;
}
function rawBody(req: Request): Buffer {
  if (!Buffer.isBuffer(req.body)) throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Webhook payload is invalid');
  return req.body;
}
function methodNotAllowed(_req: Request, res: Response) {
  res.status(405).setHeader('Allow', 'POST').end();
}
function authSecret(value: unknown): string | null {
  return typeof value === 'string' && value.length >= 24 ? value : null;
}

providerWebhooksRouter.post('/communication/resend/:providerConfigId', rawJsonBody, async (req, res) => {
  const raw = rawBody(req);
  const config = await loadWebhookConfig(routeConfigId(req), 'resend', 'email');
  const signingSecret = authSecret(config.credentials.webhook_signing_secret);
  const headers = {
    'svix-id': req.get('svix-id') ?? undefined,
    'svix-timestamp': req.get('svix-timestamp') ?? undefined,
    'svix-signature': req.get('svix-signature') ?? undefined,
  };
  if (!signingSecret || !verifyResendSignature({ rawBody: raw, headers, secret: signingSecret })) {
    throw new AppError(401, 'WEBHOOK_AUTHENTICATION_FAILED', 'Webhook authentication failed');
  }
  const events = normalizeResendEvent(parseRawJson(raw), headers['svix-id']!);
  await persistVerifiedProviderEvents({ config, provider: 'resend', channel: 'email', rawBody: raw, verificationMethod: 'resend_svix', events });
  res.status(200).json({ received: true });
});
providerWebhooksRouter.all('/communication/resend/:providerConfigId', methodNotAllowed);

providerWebhooksRouter.get('/communication/meta/whatsapp/:providerConfigId', async (req, res) => {
  const config = await loadWebhookConfig(routeConfigId(req), 'meta_cloud', 'whatsapp');
  const token = authSecret(config.credentials.webhook_verify_token);
  const challenge = token ? verifyMetaChallenge(req.query as Record<string, unknown>, token) : null;
  if (!challenge) throw new AppError(403, 'WEBHOOK_VERIFICATION_FAILED', 'Webhook verification failed');
  res.type('text/plain').status(200).send(challenge);
});

providerWebhooksRouter.post('/communication/meta/whatsapp/:providerConfigId', rawJsonBody, async (req, res) => {
  const raw = rawBody(req);
  const config = await loadWebhookConfig(routeConfigId(req), 'meta_cloud', 'whatsapp');
  const appSecret = authSecret(config.credentials.app_secret);
  if (!appSecret || !verifyMetaSignature(raw, req.get('x-hub-signature-256'), appSecret)) {
    throw new AppError(401, 'WEBHOOK_AUTHENTICATION_FAILED', 'Webhook authentication failed');
  }
  const events = normalizeMetaWebhook(parseRawJson(raw));
  for (const event of events) {
    if (!(await validateMetaAccount(config, event.wabaId, event.phoneNumberId))) {
      throw new AppError(403, 'WEBHOOK_ACCOUNT_UNAUTHORIZED', 'Webhook account is not authorized');
    }
  }
  await persistVerifiedProviderEvents({ config, provider: 'meta_cloud', channel: 'whatsapp', rawBody: raw, verificationMethod: 'meta_app_secret', events });
  res.status(200).json({ received: true });
});
providerWebhooksRouter.all('/communication/meta/whatsapp/:providerConfigId', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'POST') return next();
  res.status(405).setHeader('Allow', 'GET, POST').end();
});

async function msg91Webhook(req: Request, res: Response, provider: ProviderId, channel: ExternalChannel) {
  const raw = rawBody(req);
  const config = await loadWebhookConfig(routeConfigId(req), provider, channel);
  const expectedSecret = authSecret(config.credentials.webhook_secret);
  const providedSecret = req.get('x-studentconnect-webhook-secret') ?? '';
  if (!expectedSecret || !safeSecretEqual(expectedSecret, providedSecret)) {
    throw new AppError(401, 'WEBHOOK_AUTHENTICATION_FAILED', 'Webhook authentication failed');
  }
  const payload = parseRawJson(raw);
  const events = channel === 'sms' ? normalizeMsg91SmsWebhook(payload) : normalizeMsg91WhatsAppWebhook(payload);
  const senderAuthorized = await Promise.all(events.map((event) => event.providerSenderRef ? validateProviderSender(config, event.providerSenderRef) : false));
  if (senderAuthorized.some((authorized) => !authorized)) {
    throw new AppError(403, 'WEBHOOK_ACCOUNT_UNAUTHORIZED', 'Webhook sender is not authorized');
  }
  await persistVerifiedProviderEvents({ config, provider: 'msg91', channel, rawBody: raw, verificationMethod: 'msg91_shared_header', events });
  res.status(200).json({ received: true });
}

providerWebhooksRouter.post('/communication/msg91/sms/:providerConfigId', rawJsonBody, async (req, res) => msg91Webhook(req, res, 'msg91', 'sms'));
providerWebhooksRouter.all('/communication/msg91/sms/:providerConfigId', methodNotAllowed);
providerWebhooksRouter.post('/communication/msg91/whatsapp/:providerConfigId', rawJsonBody, async (req, res) => msg91Webhook(req, res, 'msg91', 'whatsapp'));
providerWebhooksRouter.all('/communication/msg91/whatsapp/:providerConfigId', methodNotAllowed);

