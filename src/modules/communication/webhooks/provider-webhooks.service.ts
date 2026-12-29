import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Json } from '../../../types/supabase.js';
import { decryptStoredProviderCredentials } from '../providers/credentials.service.js';
import type { ExternalChannel, ProviderId } from '../providers/registry.js';

const configSchema = z.object({
  id: z.uuid(), provider: z.string(), channel: z.string(), provider_account_id: z.string(),
  status: z.string(), is_simulated: z.boolean(), config: z.record(z.string(), z.unknown()),
}).passthrough();
const jsonObject = z.record(z.string(), z.unknown());
const webhookError = () => new AppError(401, 'WEBHOOK_AUTHENTICATION_FAILED', 'Webhook authentication failed');

export type WebhookConfig = z.infer<typeof configSchema> & { credentials: Record<string, unknown> };
export type NormalizedProviderEvent = {
  eventKey: string;
  providerEventId?: string;
  providerMessageId?: string;
  providerRequestId?: string;
  providerAccountRef?: string;
  providerSenderRef?: string;
  eventType: string;
  normalizedStatus: 'accepted' | 'sent' | 'delivered' | 'read' | 'delayed' | 'failed' | 'bounced' | 'complained' | 'ignored';
  occurredAt?: string;
  recipient?: string;
  safePayload: Record<string, unknown>;
  billingEvidence?: Record<string, unknown>;
};

export async function loadWebhookConfig(configId: string, provider: ProviderId, channel: ExternalChannel): Promise<WebhookConfig> {
  const { data, error } = await adminDb().from('communication_provider_configs')
    .select('id,provider,channel,provider_account_id,status,is_simulated,config')
    .eq('id', configId).maybeSingle();
  if (error || !data) throw webhookError();
  const parsed = configSchema.safeParse(data);
  if (!parsed.success || parsed.data.provider !== provider || parsed.data.channel !== channel || parsed.data.status !== 'active' || parsed.data.is_simulated) throw webhookError();
  try {
    const credentials = await decryptStoredProviderCredentials(configId);
    return { ...parsed.data, credentials };
  } catch {
    throw webhookError();
  }
}

export function safeSecretEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export function verifyResendSignature(input: { rawBody: Buffer; headers: Record<string, string | undefined>; secret: string; nowSeconds?: number; toleranceSeconds?: number }): boolean {
  const id = input.headers['svix-id'] ?? '';
  const timestamp = input.headers['svix-timestamp'] ?? '';
  const signatures = input.headers['svix-signature'] ?? '';
  if (!/^msg_[A-Za-z0-9_-]{8,}$/.test(id) || !/^\d{10}$/.test(timestamp) || !signatures || !input.secret.startsWith('whsec_')) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs((input.nowSeconds ?? Math.floor(Date.now() / 1000)) - ts) > (input.toleranceSeconds ?? 300)) return false;
  const secret = Buffer.from(input.secret.slice('whsec_'.length), 'base64');
  if (secret.length < 16) return false;
  const expected = createHmac('sha256', secret).update(`${id}.${timestamp}.`).update(input.rawBody).digest('base64');
  return signatures.split(/\s+/).some((entry) => {
    const [version, value] = entry.split(',', 2);
    return version === 'v1' && typeof value === 'string' && safeSecretEqual(expected, value);
  });
}

export function verifyMetaSignature(rawBody: Buffer, signature: string | undefined, appSecret: string): boolean {
  if (!signature || !/^sha256=[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  return safeSecretEqual(expected.toLowerCase(), signature.toLowerCase());
}

export function verifyMetaChallenge(query: Record<string, unknown>, expectedToken: string): string | null {
  const mode = query['hub.mode'];
  const token = query['hub.verify_token'];
  const challenge = query['hub.challenge'];
  if (mode !== 'subscribe' || typeof token !== 'string' || typeof challenge !== 'string' || challenge.length < 1 || challenge.length > 512) return null;
  return safeSecretEqual(token, expectedToken) ? challenge : null;
}

function object(value: unknown): Record<string, unknown> | null {
  const parsed = jsonObject.safeParse(value);
  return parsed.success ? parsed.data : null;
}
function string(value: unknown, max = 512): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;
}
function timestamp(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const date = new Date(value * 1000);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
  if (typeof value === 'string' && value.length <= 64) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
  return undefined;
}
function stableKey(parts: unknown[]): string {
  return createHash('sha256').update(parts.map((part) => String(part ?? '')).join('\u001f')).digest('hex');
}
function eventStatus(value: string): NormalizedProviderEvent['normalizedStatus'] {
  const status = value.toLowerCase().replace(/^email\./, '');
  if (['accepted', 'submitted'].includes(status)) return 'accepted';
  if (['sent', '0'].includes(status)) return 'sent';
  if (['delivered', '1'].includes(status)) return 'delivered';
  if (['read'].includes(status)) return 'read';
  if (['delayed', 'delivery_delayed', 'pending'].includes(status)) return 'delayed';
  if (['bounced'].includes(status)) return 'bounced';
  if (['complained'].includes(status)) return 'complained';
  if (['failed', 'suppressed', 'rejected', '2', '9', '16', '17', '20', '25'].includes(status)) return 'failed';
  return 'ignored';
}

export function normalizeResendEvent(payload: unknown, webhookEventId: string): NormalizedProviderEvent[] {
  const root = object(payload); const data = object(root?.data);
  const eventType = string(root?.type, 100);
  if (!root || !data || !eventType) throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Webhook payload is invalid');
  const status = eventStatus(eventType);
  const to = Array.isArray(data.to) ? data.to.filter((v): v is string => typeof v === 'string' && v.length <= 320) : [];
  const bounce = object(data.bounce);
  return [{
    eventKey: webhookEventId,
    providerEventId: webhookEventId,
    providerMessageId: string(data.email_id, 300),
    eventType,
    normalizedStatus: status,
    occurredAt: timestamp(root.created_at) ?? timestamp(data.created_at),
    ...(to.length === 1 ? { recipient: to[0]!.trim().toLowerCase() } : {}),
    safePayload: {
      ...(string(object(data.tags)?.studentconnect_delivery_id, 36)
        ? { studentconnect_delivery_id: string(object(data.tags)?.studentconnect_delivery_id, 36) }
        : {}),
      ...(string(bounce?.type, 32) ? { bounce_type: string(bounce?.type, 32) } : {}),
      ...(string(bounce?.subType, 64) ? { bounce_subtype: string(bounce?.subType, 64) } : {}),
    },
  }];
}

export function normalizeMetaWebhook(payload: unknown): Array<NormalizedProviderEvent & { wabaId: string; phoneNumberId: string }> {
  const root = object(payload);
  if (!root || !Array.isArray(root.entry)) throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Webhook payload is invalid');
  const events: Array<NormalizedProviderEvent & { wabaId: string; phoneNumberId: string }> = [];
  for (const entryValue of root.entry) {
    const entry = object(entryValue); const wabaId = string(entry?.id, 64);
    if (!entry || !wabaId || !Array.isArray(entry.changes)) continue;
    for (const changeValue of entry.changes) {
      const change = object(changeValue); const value = object(change?.value); const metadata = object(value?.metadata);
      const phoneNumberId = string(metadata?.phone_number_id, 64);
      if (change?.field !== 'messages' || !value || !phoneNumberId || !Array.isArray(value.statuses)) continue;
      for (const statusValue of value.statuses) {
        const row = object(statusValue); const messageId = string(row?.id, 300); const statusText = string(row?.status, 32);
        if (!row || !messageId || !statusText) continue;
        const errors = Array.isArray(row.errors) ? row.errors.map(object).filter((v): v is Record<string, unknown> => v !== null) : [];
        const errorCodes = errors.map((error) => error.code).filter((code) => typeof code === 'number' || typeof code === 'string').slice(0, 5);
        const pricing = object(row.pricing);
        const occurredAt = timestamp(row.timestamp);
        events.push({
          eventKey: stableKey([wabaId, phoneNumberId, messageId, statusText, occurredAt, ...errorCodes]),
          providerMessageId: messageId,
          providerAccountRef: wabaId,
          providerSenderRef: phoneNumberId,
          eventType: `whatsapp.${statusText.toLowerCase()}`,
          normalizedStatus: eventStatus(statusText),
          ...(occurredAt ? { occurredAt } : {}),
          ...(string(row.recipient_id, 32) ? { recipient: string(row.recipient_id, 32) } : {}),
          safePayload: { error_codes: errorCodes },
          billingEvidence: pricing ? {
            ...(typeof pricing.billable === 'boolean' ? { billable: pricing.billable } : {}),
            ...(string(pricing.category, 64) ? { category: string(pricing.category, 64) } : {}),
            ...(string(pricing.pricing_model, 64) ? { pricing_model: string(pricing.pricing_model, 64) } : {}),
          } : {},
          wabaId, phoneNumberId,
        });
      }
    }
  }
  return events;
}

export function normalizeMsg91SmsWebhook(payload: unknown): NormalizedProviderEvent[] {
  let source: unknown = payload;
  const root = object(payload);
  if (typeof root?.data === 'string') {
    try { source = JSON.parse(root.data) as unknown; } catch { throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Webhook payload is invalid'); }
  }
  const rows: unknown[] = Array.isArray(source) ? source : [source];
  const result: NormalizedProviderEvent[] = [];
  for (const rowValue of rows) {
    const row = object(rowValue); if (!row) continue;
    const reports = Array.isArray(row.report) ? row.report : [row];
    for (const reportValue of reports) {
      const report = object(reportValue); if (!report) continue;
      const requestId = string(row.requestId ?? report.requestId, 300);
      const recipient = string(report.number ?? report.telNum ?? row.telNum, 32);
      const rawStatus = report.status ?? row.status ?? report.desc ?? row.eventName;
      const statusValue = string(rawStatus, 64) ?? (typeof rawStatus === 'number' && Number.isInteger(rawStatus) ? String(rawStatus) : undefined);
      if (!requestId || !statusValue) continue;
      const occurredAt = timestamp(report.date ?? row.deliveryTime ?? row.ts);
      const providerEventId = string(report.eventId ?? row.eventId, 200);
      const eventType = string(report.eventName ?? row.eventName ?? report.desc, 100) ?? statusValue;
      result.push({
        eventKey: providerEventId ?? stableKey([requestId, recipient, statusValue, occurredAt, report.desc ?? row.desc]),
        ...(providerEventId ? { providerEventId } : {}), providerRequestId: requestId,
        ...(recipient ? { recipient } : {}), eventType, normalizedStatus: eventStatus(statusValue), ...(occurredAt ? { occurredAt } : {}),
        providerAccountRef: string(row.userId, 160), providerSenderRef: string(row.senderId ?? row.sender, 160),
        safePayload: {
          ...(string(report.failedReason ?? row.failureReason, 80) ? { failure_code: string(report.failedReason ?? row.failureReason, 80) } : {}),
          ...(string(report.desc ?? row.desc, 32) ? { provider_description: string(report.desc ?? row.desc, 32) } : {}),
        },
        billingEvidence: {
          ...(typeof report.credit === 'string' && /^\d{1,8}(?:\.\d{1,6})?$/.test(report.credit) ? { reported_credit: report.credit } : {}),
          ...(typeof row.credit === 'string' && /^\d{1,8}(?:\.\d{1,6})?$/.test(row.credit) ? { reported_credit: row.credit } : {}),
          ...(typeof report.amount === 'string' && /^\d{1,8}(?:\.\d{1,6})?$/.test(report.amount) ? { reported_amount: report.amount } : {}),
        },
      });
    }
  }
  if (result.length === 0) throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Webhook payload contains no supported delivery reports');
  return result;
}

export function normalizeMsg91WhatsAppWebhook(payload: unknown): NormalizedProviderEvent[] {
  const row = object(payload);
  if (!row || string(row.direction, 8) !== '1') return [];
  const eventType = string(row.eventName, 64);
  const requestId = string(row.requestId, 300);
  const messageId = string(row.uuid, 300);
  if (!eventType || (!requestId && !messageId)) throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Webhook payload is invalid');
  const occurredAt = timestamp(row.ts ?? row.requestedAt);
  const eventId = string(row.eventId, 200);
  return [{
    eventKey: eventId ?? stableKey([requestId, messageId, row.customerNumber, eventType, occurredAt]),
    ...(eventId ? { providerEventId: eventId } : {}), ...(messageId ? { providerMessageId: messageId } : {}),
    ...(requestId ? { providerRequestId: requestId } : {}), eventType: `whatsapp.${eventType.toLowerCase()}`,
    normalizedStatus: eventStatus(eventType), ...(occurredAt ? { occurredAt } : {}),
    ...(string(row.customerNumber, 32) ? { recipient: string(row.customerNumber, 32) } : {}),
    providerAccountRef: string(row.companyId, 160), providerSenderRef: string(row.integratedNumber, 32),
    safePayload: { ...(string(row.reason, 80) ? { failure_code: string(row.reason, 80) } : {}) },
    billingEvidence: {},
  }];
}

export async function validateProviderSender(config: WebhookConfig, senderRef: string | undefined): Promise<boolean> {
  if (!senderRef) return false;
  const { data, error } = await adminDb().from('communication_sender_identities')
    .select('sender_value,provider_identity_ref,activation_status')
    .eq('provider_config_id', config.id).eq('channel', config.channel).eq('provider', config.provider)
    .eq('activation_status', 'active');
  if (error || !data?.length) return false;
  const expected = senderRef.replace(/^\+/, '').toLowerCase();
  return data.some((sender) => [sender.sender_value, sender.provider_identity_ref].some((value) => typeof value === 'string' && value.replace(/^\+/, '').toLowerCase() === expected));
}

export async function validateMetaAccount(config: WebhookConfig, wabaId: string, phoneNumberId: string): Promise<boolean> {
  if (config.provider !== 'meta_cloud' || string(config.config.waba_id, 64) !== wabaId) return false;
  if (string(config.config.phone_number_id, 64) === phoneNumberId) return true;
  return validateProviderSender(config, phoneNumberId);
}

export async function persistVerifiedProviderEvents(input: {
  config: WebhookConfig;
  provider: ProviderId;
  channel: ExternalChannel;
  rawBody: Buffer;
  verificationMethod: 'resend_svix' | 'meta_app_secret' | 'msg91_shared_header';
  events: NormalizedProviderEvent[];
}) {
  const db = adminDb();
  const payloadHash = createHash('sha256').update(input.rawBody).digest('hex');
  const unique = new Map(input.events.map((event) => [event.eventKey, event]));
  for (const event of unique.values()) {
    const { data, error } = await db.rpc('service_ingest_communication_provider_event', {
      p_provider_config_id: input.config.id,
      p_provider: input.provider,
      p_channel: input.channel,
      p_event_key: event.eventKey,
      p_provider_event_id: event.providerEventId ?? null,
      p_provider_message_id: event.providerMessageId ?? null,
      p_provider_request_id: event.providerRequestId ?? null,
      p_provider_account_ref: event.providerAccountRef ?? null,
      p_provider_sender_ref: event.providerSenderRef ?? null,
      p_event_type: event.eventType,
      p_normalized_status: event.normalizedStatus,
      p_occurred_at: event.occurredAt ?? null,
      p_payload_hash: payloadHash,
      p_safe_payload: event.safePayload as unknown as Json,
      p_billing_evidence: (event.billingEvidence ?? {}) as unknown as Json,
      p_verification_method: input.verificationMethod,
      p_recipient: event.recipient ?? null,
    });
    if (error || !data) throw new AppError(503, 'WEBHOOK_PERSISTENCE_FAILED', 'Unable to persist verified provider event');
  }
}

export function parseRawJson(rawBody: Buffer): unknown {
  try { return JSON.parse(rawBody.toString('utf8')) as unknown; }
  catch { throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Webhook payload is invalid'); }
}

