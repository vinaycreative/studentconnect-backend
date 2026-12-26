import { Router, type Request, type Response } from 'express';
import express from 'express';
import { z } from 'zod';
import { AppError } from '../../../middleware/error.middleware.js';
import type { ExternalChannel, ProviderId } from '../providers/registry.js';
import {
  loadWebhookConfig, normalizeMetaWebhook, normalizeMsg91SmsWebhook, normalizeMsg91WhatsAppWebhook,
  normalizeResendEvent, parseRawJson, persistVerifiedProviderEvents, safeSecretEqual,
  validateMetaAccount, validateProviderSender, verifyMetaChallenge, verifyMetaSignature, verifyResendSignature,
} from './provider-webhooks.service.js';

export const providerWebhooksRouter = Router();
const configId = z.uuid();
const rawJsonBody = express.raw({ type: 'application/json', limit: '256kb' });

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

