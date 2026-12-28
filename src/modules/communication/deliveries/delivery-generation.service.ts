import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Json } from '../../../types/supabase.js';
import type { ExternalChannel, OwnershipModel, ProviderId } from '../providers/registry.js';
import { isSimulatedProvidersAllowed } from '../providers/registry.js';
import { maskEmail, maskPhone } from '../requests/contracts.js';
import { emailSchema, phoneSchema } from '../../../utils/validation.js';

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
};

/**
 * Idempotently generates durable logical external delivery records for a communication request.
 * Never creates duplicate deliveries on repeated calls (unique institute_id + idempotency_key),
 * never creates external deliveries for in-app notifications, and fails closed for real dispatch
 * during COM-BE-11.
 */
export async function generateDeliveriesForRequest(input: GenerateDeliveriesInput): Promise<{
  generated: number;
  skipped: number;
  deliveryIds: string[];
}> {
  if (!input.isSimulated) {
    throw new AppError(422, 'REAL_DELIVERY_DISABLED', 'Real external delivery generation is disabled until COM-BE-12..17');
  }
  if (!isSimulatedProvidersAllowed()) {
    throw new AppError(403, 'SIMULATED_DISABLED', 'Simulated deliveries are disabled in production');
  }

  const db = adminDb();
  const { data: reqRow, error: reqErr } = await db
    .from('communication_requests')
    .select('id,institute_id,announcement_id,status,title,subject,content')
    .eq('institute_id', input.instituteId)
    .eq('id', input.requestId)
    .maybeSingle();
  if (reqErr) throw new AppError(500, 'DELIVERY_DB_ERROR', 'Unable to load communication request');
  if (!reqRow) throw new AppError(404, 'NOT_FOUND', 'Communication request not found');
  if (reqRow.status === 'cancelled') {
    return { generated: 0, skipped: 0, deliveryIds: [] };
  }

  const { data: recipients, error: recErr } = await db
    .from('communication_request_recipients')
    .select('id,recipient_type,student_id,member_id,guardian_slot,enquiry_id,destination_hash,destination_masked,rendered_title,rendered_message,template_id')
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

  let generated = 0;
  let skipped = 0;
  const deliveryIds: string[] = [];

  for (const r of recipients ?? []) {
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
    if (!parsedDestination.success || !r.destination_hash) {
      // Request targeting owns contact normalization and keyed consent hashing.
      // Never substitute an unkeyed hash or persist an unverified destination.
      skipped += 1;
      continue;
    }
    const normalized = parsedDestination.data;
    const destHash = r.destination_hash;
    const destMasked = r.destination_masked ?? (input.channel === 'email' ? maskEmail(normalized) : maskPhone(normalized)) ?? '***';
    const idemKey = `delivery:${input.requestId}:${r.id}:${input.channel}`;

    const content: Record<string, unknown> = {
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
        rendered_subject: reqRow.subject ?? reqRow.title,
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
      skipped += 1;
    }
  }

  return { generated, skipped, deliveryIds };
}
