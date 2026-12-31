import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Json } from '../../../types/supabase.js';
import type { ExternalChannel, OwnershipModel, ProviderId } from '../providers/registry.js';
import { isSimulatedProvidersAllowed } from '../providers/registry.js';
import { maskEmail, maskPhone } from '../requests/contracts.js';
import { emailSchema, phoneSchema } from '../../../utils/validation.js';
import { contacts } from '../settings/consent.service.js';
import { resolveInstituteChannelProvider } from '../providers/resolver.service.js';
import { resolveSenderIdentity } from '../senders/resolver.service.js';
import { isCommunicationEntitled, resolveCommunicationEntitlements } from '../pricing/entitlements.service.js';

export type DeliveryRecipientRendering = {
  recipient_type: string;
  student_id: string | null;
  member_id: string | null;
  guardian_slot: number | null;
  enquiry_id: string | null;
  subject: string;
  text: string;
  html?: string;
};

export const deliveryRecipientKey = (recipient: Pick<DeliveryRecipientRendering, 'recipient_type' | 'student_id' | 'member_id' | 'guardian_slot' | 'enquiry_id'>): string =>
  [recipient.recipient_type, recipient.student_id ?? '', recipient.member_id ?? '', recipient.guardian_slot ?? '', recipient.enquiry_id ?? ''].join(':');

export type GenerateDeliveriesInput = {
  instituteId: string;
  requestId: string;
  channel: ExternalChannel;
  providerConfigId: string;
  provider: ProviderId;
  providerOwnershipModel: OwnershipModel;
  senderIdentityId?: string | null;
  templateId?: string | null;
  templateApprovalId?: string | null;
  isSimulated: boolean;
  maxAttempts?: number;
  simulationScenario?: string;
  recipientRenderings?: DeliveryRecipientRendering[];
};

/**
 * Idempotently generates durable logical external delivery records for a communication request.
 * Never creates duplicate deliveries on repeated calls (unique institute_id + idempotency_key),
 * never creates external deliveries for in-app notifications, and prepares only StudentConnect-managed
 * Resend email records when real dispatch remains disabled.
 */
export async function generateDeliveriesForRequest(input: GenerateDeliveriesInput): Promise<{
  generated: number;
  existing: number;
  skipped: number;
  deliveryIds: string[];
}> {
  if (input.isSimulated && !isSimulatedProvidersAllowed()) {
    throw new AppError(403, 'SIMULATED_DISABLED', 'Simulated deliveries are disabled in production');
  }
  if (!input.isSimulated) {
    if (input.channel !== 'email' || input.provider !== 'resend' || input.providerOwnershipModel !== 'managed') {
      throw new AppError(422, 'REAL_DELIVERY_PREPARATION_UNAVAILABLE', 'Only StudentConnect-managed Resend email can be prepared');
    }
  }

  const db = adminDb();
  const { data: reqRow, error: reqErr } = await db
    .from('communication_requests')
    .select('id,institute_id,announcement_id,status,title,subject,content,channels,attachments,external_simulation_only,provider_summary')
    .eq('institute_id', input.instituteId)
    .eq('id', input.requestId)
    .maybeSingle();
  if (reqErr) throw new AppError(500, 'DELIVERY_DB_ERROR', 'Unable to load communication request');
  if (!reqRow) throw new AppError(404, 'NOT_FOUND', 'Communication request not found');
  if (reqRow.status === 'cancelled') {
    return { generated: 0, existing: 0, skipped: 0, deliveryIds: [] };
  }
  if (!Array.isArray(reqRow.channels) || !reqRow.channels.includes(input.channel)) {
    throw new AppError(409, 'DELIVERY_CHANNEL_NOT_REQUESTED', 'Delivery channel is not part of the communication request');
  }
  if (!input.isSimulated) {
    if (reqRow.external_simulation_only) {
      throw new AppError(409, 'SIMULATED_REQUEST_ONLY', 'A simulated request cannot create managed external delivery records');
    }
    const providerSummary = reqRow.provider_summary && typeof reqRow.provider_summary === 'object'
      ? reqRow.provider_summary as Record<string, unknown>
      : {};
    const emailSummary = providerSummary.email && typeof providerSummary.email === 'object'
      ? providerSummary.email as { provider?: { provider?: string; provider_config_id?: string; ownership_model?: string }; sender?: { sender_identity_id?: string } }
      : undefined;
    if (emailSummary?.provider?.provider !== input.provider
      || emailSummary.provider.provider_config_id !== input.providerConfigId
      || emailSummary.provider.ownership_model !== input.providerOwnershipModel
      || (emailSummary.sender?.sender_identity_id ?? null) !== (input.senderIdentityId ?? null)) {
      throw new AppError(409, 'DELIVERY_PROVIDER_CONTEXT_CHANGED', 'The request provider or sender snapshot no longer matches');
    }
    const entitlements = await resolveCommunicationEntitlements(input.instituteId);
    if (!isCommunicationEntitled(entitlements, 'email', 'managed')) {
      throw new AppError(403, 'EMAIL_ENTITLEMENT_DISABLED', 'Managed email preparation is not enabled for this institute');
    }
    const provider = await resolveInstituteChannelProvider(input.instituteId, 'email');
    if (!provider.preparation_available || provider.provider_config_id !== input.providerConfigId || provider.provider !== 'resend') {
      throw new AppError(409, 'PROVIDER_PREPARATION_UNAVAILABLE', 'Managed Resend email provider is not verified and active for this institute');
    }
    const sender = await resolveSenderIdentity({
      instituteId: input.instituteId, channel: 'email', providerConfigId: input.providerConfigId,
      senderIdentityId: input.senderIdentityId ?? undefined,
    });
    if (!sender.preparation_available) {
      throw new AppError(409, 'SENDER_PREPARATION_UNAVAILABLE', 'Managed Resend sender is not assigned, verified and active');
    }
  }

  const { data: recipients, error: recErr } = await db
    .from('communication_request_recipients')
    .select('id,recipient_type,student_id,member_id,guardian_slot,enquiry_id,destination_hash,destination_masked,rendered_title,rendered_message,template_id,channel_summary')
    .eq('institute_id', input.instituteId)
    .eq('request_id', input.requestId)
    .order('id', { ascending: true });
  if (recErr) throw new AppError(500, 'DELIVERY_DB_ERROR', 'Unable to load request recipients');

  const studentIds = [...new Set((recipients ?? []).map((r) => r.student_id).filter((id): id is string => Boolean(id)))];
  const memberIds = [...new Set((recipients ?? []).map((r) => r.member_id).filter((id): id is string => Boolean(id)))];
  const enquiryIds = [...new Set((recipients ?? []).map((r) => r.enquiry_id).filter((id): id is string => Boolean(id)))];

  const [{ data: students }, { data: members }, { data: enquiries }] = await Promise.all([
    studentIds.length ? db.from('students').select('id,email,phone,guardian_details').eq('institute_id', input.instituteId).in('id', studentIds) : Promise.resolve({ data: [] }),
    memberIds.length ? db.from('institute_members').select('id,email,phone').eq('institute_id', input.instituteId).in('id', memberIds) : Promise.resolve({ data: [] }),
    enquiryIds.length ? db.from('student_enquiries').select('id,email,phone').eq('institute_id', input.instituteId).in('id', enquiryIds) : Promise.resolve({ data: [] }),
  ]);

  const studentMap = new Map((students ?? []).map((s) => [s.id, s]));
  const memberMap = new Map((members ?? []).map((m) => [m.id, m]));
  const enquiryMap = new Map((enquiries ?? []).map((e) => [e.id, e]));
  const renderingMap = new Map((input.recipientRenderings ?? []).map((rendering) => [deliveryRecipientKey(rendering), rendering]));

  let generated = 0;
  let existing = 0;
  let skipped = 0;
  const deliveryIds: string[] = [];

  for (const r of recipients ?? []) {
    if (!input.isSimulated) {
      const channelSummary = r.channel_summary && typeof r.channel_summary === 'object'
        ? r.channel_summary as Record<string, { status?: string }>
        : {};
      if (channelSummary[input.channel]?.status !== 'eligible' || r.recipient_type === 'enquiry') {
        skipped += 1;
        continue;
      }
    }
    let rawDest: string | null = null;
    if (r.recipient_type === 'student' && r.student_id) {
      const s = studentMap.get(r.student_id);
      rawDest = input.channel === 'email' ? (s?.email ?? null) : (s?.phone ?? null);
    } else if (r.recipient_type === 'member' && r.member_id) {
      const m = memberMap.get(r.member_id);
      rawDest = input.channel === 'email' ? (m?.email ?? null) : (m?.phone ?? null);
    } else if (r.recipient_type === 'guardian' && r.student_id && r.guardian_slot !== null) {
      const s = studentMap.get(r.student_id);
      const gs = Array.isArray(s?.guardian_details) ? s.guardian_details : [];
      const g = gs[r.guardian_slot] as { email?: string; phone?: string } | undefined;
      rawDest = input.channel === 'email' ? (g?.email ?? null) : (g?.phone ?? null);
    } else if (r.recipient_type === 'enquiry' && r.enquiry_id) {
      const e = enquiryMap.get(r.enquiry_id);
      rawDest = input.channel === 'email' ? (e?.email ?? null) : (e?.phone ?? null);
    }

    if (!rawDest) {
      skipped += 1;
      continue;
    }

    const parsedDestination = input.channel === 'email'
      ? emailSchema.safeParse(rawDest)
      : phoneSchema.safeParse(rawDest);
    if (!parsedDestination.success || (!input.isSimulated && !r.destination_hash)) {
      // Request targeting owns contact normalization and keyed consent hashing.
      // Never substitute an unkeyed hash or persist an unverified destination.
      skipped += 1;
      continue;
    }
    const normalized = parsedDestination.data;
    const currentContact = r.recipient_type === 'student' && r.student_id
      ? contacts({ instituteId: input.instituteId, id: r.student_id, kind: 'student' }, studentMap.get(r.student_id)!, input.channel).find((contact) => contact.kind === 'student')
      : r.recipient_type === 'member' && r.member_id
        ? contacts({ instituteId: input.instituteId, id: r.member_id, kind: 'member' }, memberMap.get(r.member_id)!, input.channel).find((contact) => contact.kind === 'member')
        : r.recipient_type === 'guardian' && r.student_id && r.guardian_slot !== null
          ? contacts({ instituteId: input.instituteId, id: r.student_id, kind: 'student' }, studentMap.get(r.student_id)!, input.channel).find((contact) => contact.kind === 'guardian' && contact.slot === r.guardian_slot)
          : undefined;
    if (!currentContact || (r.destination_hash && currentContact.hash !== r.destination_hash) || (!input.isSimulated && !r.destination_hash)) {
      skipped += 1;
      continue;
    }
    const destHash = r.destination_hash ?? currentContact.hash;
    const destMasked = r.destination_masked ?? (input.channel === 'email' ? maskEmail(normalized) : maskPhone(normalized)) ?? '***';
    const idemKey = `delivery:${input.requestId}:${r.id}:${input.channel}`;

    const rendering = renderingMap.get(deliveryRecipientKey(r));
    if (!input.isSimulated && !rendering) {
      skipped += 1;
      continue;
    }
    const content: Record<string, unknown> = {
      ...(rendering ? { text: rendering.text } : {}),
      ...(rendering?.html ? { html: rendering.html } : {}),
      ...(Array.isArray(reqRow.attachments) && reqRow.attachments.length > 0
        ? { attachment_refs: reqRow.attachments }
        : {}),
      body: r.rendered_message ?? reqRow.content,
      title: r.rendered_title ?? reqRow.title,
      ...(input.simulationScenario ? { simulation_scenario: input.simulationScenario } : {}),
    };

    const { data: inserted, error: insErr } = await db
      .from('institute_notification_deliveries')
      .upsert({
        institute_id: input.instituteId,
        request_id: input.requestId,
        request_recipient_id: r.id,
        announcement_id: reqRow.announcement_id,
        recipient_type: r.recipient_type,
        student_id: r.student_id,
        member_id: r.member_id,
        guardian_slot: r.guardian_slot,
        enquiry_id: r.enquiry_id,
        channel: input.channel,
        destination_hash: destHash,
        destination_masked: destMasked,
        destination_snapshot: normalized,
        provider_config_id: input.providerConfigId,
        provider: input.provider,
        provider_ownership_model: input.providerOwnershipModel,
        sender_identity_id: input.senderIdentityId ?? null,
        template_id: input.templateId ?? r.template_id,
        template_approval_id: input.templateApprovalId ?? null,
        rendered_subject: rendering?.subject ?? reqRow.subject ?? reqRow.title,
        rendered_content: content as unknown as NonNullable<Json>,
        is_simulated: input.isSimulated,
        idempotency_key: idemKey,
        status: 'queued',
        max_attempts: Math.min(Math.max(input.maxAttempts ?? 3, 1), 20),
      }, { onConflict: 'institute_id,idempotency_key', ignoreDuplicates: true })
      .select('id')
      .maybeSingle();

    if (insErr) throw new AppError(500, 'DELIVERY_DB_ERROR', 'Unable to persist delivery record');
    if (inserted?.id) {
      generated += 1;
      deliveryIds.push(inserted.id);
    } else {
      const { data: prior, error: priorError } = await db.from('institute_notification_deliveries')
        .select('id').eq('institute_id', input.instituteId).eq('idempotency_key', idemKey).maybeSingle();
      if (priorError) throw new AppError(500, 'DELIVERY_DB_ERROR', 'Unable to verify existing delivery record');
      if (prior?.id) {
        existing += 1;
        deliveryIds.push(prior.id);
      } else {
        skipped += 1;
      }
    }
  }

  return { generated, existing, skipped, deliveryIds };
}
