import { randomUUID } from 'node:crypto';
import { adminDb } from '../../../config/db.js';
import { logger } from '../../../shared/logger.js';
import type { Json } from '../../../types/supabase.js';
import type { ExternalChannel, OwnershipModel, ProviderId } from '../providers/registry.js';
import { quietUntil } from '../settings/eligibility.service.js';
import { loadSettings } from '../settings/settings.service.js';
import { evaluateExecutionBillingGuard, selectDeliveryAdapter, type ProviderDeliveryAdapter } from './adapter.js';
import type { DeliveryWorkerConfig } from './config.js';
import { ResendEmailAdapter } from './email/resend-adapter.js';
import { SmtpEmailAdapter } from './email/smtp-adapter.js';
import { resolveManagedResendExecution, type ManagedResendDeliveryContext, type ManagedResendResolution } from './managed-resend-execution.service.js';
import { classifyDeliveryOutcome } from './retry-policy.js';
import { SimulatedProviderAdapter } from './simulated-adapter.js';

type ResendWorkerAdapter = Pick<ResendEmailAdapter, 'send'>;
type DeliveryWorkerDependencies = {
  resolveManagedResend?: (delivery: ManagedResendDeliveryContext) => Promise<ManagedResendResolution>;
  resendAdapter?: ResendWorkerAdapter;
  /** Explicit local-only SMTP test hook; it requires an exact target and live eligibility callback. */
  localSmtpTest?: {
    instituteId: string;
    recipient: string;
    adapter: Pick<SmtpEmailAdapter, 'send'>;
    context: { host: string; port: number; secure: boolean; requireTls?: boolean; fromAddress: string; fromName?: string; replyTo?: string };
    authorize: (input: { instituteId: string; deliveryId: string; requestId: string | null; recipient: string }) => Promise<boolean>;
  };
  /** Integration tests can scope claims to their own institute; production omits this. */
  claimInstituteId?: string;
};

export type DeliveryWorkerTickSummary = {
  claimed: number;
  accepted: number;
  delivered: number;
  retryScheduled: number;
  failed: number;
  uncertain: number;
  deferred: number;
  suppressed: number;
  cancelled: number;
  recoveredRequeued: number;
  recoveredUncertain: number;
};

/**
 * Durable external delivery worker executing strict attempt boundaries:
 *   claim -> revalidate eligibility & cancellation -> adapter scope -> billing guard ->
 *   commit 'started' attempt -> call adapter outside DB tx -> fenced finish.
 * Managed Resend execution is behind the default-off COM-BE-44 release gate.
 */
export class DeliveryWorker {
  readonly workerId: string;
  private running = false;
  private stopRequested = false;
  private timer: NodeJS.Timeout | null = null;
  private activeTick: Promise<DeliveryWorkerTickSummary> | null = null;
  private readonly inFlightByProvider = new Map<string, number>();

  constructor(
    private readonly config: DeliveryWorkerConfig,
    private readonly simulatedAdapter: ProviderDeliveryAdapter = new SimulatedProviderAdapter(),
    private readonly clock: () => Date = () => new Date(),
    private readonly dependencies: DeliveryWorkerDependencies = {},
  ) {
    this.workerId = `delivery-worker-${randomUUID()}`;
  }

  async runOnce(): Promise<DeliveryWorkerTickSummary> {
    if (this.activeTick) return this.activeTick;
    this.activeTick = this.executeTick().finally(() => {
      this.activeTick = null;
    });
    return this.activeTick;
  }

  start(): void {
    if (!this.config.enabled || this.running) return;
    this.running = true;
    this.stopRequested = false;
    const loop = async () => {
      if (this.stopRequested) return;
      try {
        const res = await this.runOnce();
        if (res.claimed > 0 || res.recoveredRequeued > 0 || res.recoveredUncertain > 0) {
          logger.info({ workerId: this.workerId, ...res }, 'Delivery worker tick completed');
        }
      } catch (err) {
        logger.error({ workerId: this.workerId, err: err instanceof Error ? err.message : 'UNKNOWN' }, 'Delivery worker tick failed');
      } finally {
        if (!this.stopRequested) {
          this.timer = setTimeout(() => { void loop(); }, this.config.pollIntervalMs);
        }
      }
    };
    void loop();
  }

  async stop(): Promise<void> {
    this.stopRequested = true;
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.activeTick) await this.activeTick.catch(() => undefined);
  }

  private async executeTick(): Promise<DeliveryWorkerTickSummary> {
    const db = adminDb();
    const now = this.clock();
    const summary: DeliveryWorkerTickSummary = {
      claimed: 0, accepted: 0, delivered: 0, retryScheduled: 0, failed: 0,
      uncertain: 0, deferred: 0, suppressed: 0, cancelled: 0,
      recoveredRequeued: 0, recoveredUncertain: 0,
    };

    // 1. Recover expired leases (safe: started attempts move to 'uncertain', never blind retry!).
    const { data: rec, error: recoveryError } = this.dependencies.claimInstituteId
      ? await db.rpc('service_recover_stale_deliveries_scoped', {
        p_batch_size: this.config.batchSize,
        p_institute_id: this.dependencies.claimInstituteId,
      })
      : await db.rpc('service_recover_stale_deliveries', { p_batch_size: this.config.batchSize });
    if (recoveryError) throw new Error(`Delivery lease recovery failed (${recoveryError.code ?? 'DB_ERROR'})`);
    if (rec && typeof rec === 'object') {
      const r = rec as { requeued?: number; marked_uncertain?: number };
      summary.recoveredRequeued = r.requeued ?? 0;
      summary.recoveredUncertain = r.marked_uncertain ?? 0;
    }

    // 2. Atomically claim bounded batch of due deliveries.
    const { data: claimed, error: claimError } = await db.rpc('service_claim_due_deliveries_scoped', {
      p_worker_id: this.workerId,
      p_batch_size: this.config.batchSize,
      p_lease_seconds: this.config.leaseSeconds,
      p_claim_scope: this.config.realDispatchEnabled ? 'managed_resend_email' : 'simulated',
      p_institute_id: this.dependencies.claimInstituteId ?? null,
    });
    if (claimError) throw new Error(`Delivery claim failed (${claimError.code ?? 'DB_ERROR'})`);
    if (!claimed || claimed.length === 0) return summary;
    summary.claimed = claimed.length;

    for (const del of claimed) {
      const providerKey = del.provider_config_id ?? del.provider;
      const inFlight = this.inFlightByProvider.get(providerKey) ?? 0;
      if (inFlight >= this.config.concurrency) {
        await db.rpc('service_defer_or_suppress_delivery', {
          p_delivery_id: del.id,
          p_worker_id: this.workerId,
          p_fencing_token: del.fencing_token,
          p_next_status: 'deferred',
          p_reason_code: 'PROVIDER_CONCURRENCY_LIMITED',
          p_next_attempt_at: new Date(now.getTime() + 1_000).toISOString(),
        });
        summary.deferred += 1;
        continue;
      }

      this.inFlightByProvider.set(providerKey, inFlight + 1);
      try {
        await this.processSingle(del, now, summary);
      } finally {
        const nextCount = (this.inFlightByProvider.get(providerKey) ?? 1) - 1;
        if (nextCount <= 0) this.inFlightByProvider.delete(providerKey);
        else this.inFlightByProvider.set(providerKey, nextCount);
      }
    }

    return summary;
  }

  private async processSingle(
    del: {
      id: string;
      institute_id: string;
      request_id: string | null;
      request_recipient_id: string | null;
      request_type: string | null;
      request_status: string | null;
      request_category: string | null;
      channel: string;
      provider: string;
      provider_config_id: string | null;
      provider_ownership_model: string;
      sender_identity_id: string | null;
      template_id: string | null;
      template_approval_id: string | null;
      recipient_type: string;
      student_id: string | null;
      member_id: string | null;
      guardian_slot: number | null;
      destination_snapshot: string;
      destination_hash: string;
      rendered_subject: string | null;
      rendered_content: unknown;
      is_simulated: boolean;
      usage_reservation_id: string | null;
      reservation_status: string | null;
      reserved_allowance_units: number | null;
      reserved_credit_micro_paise: number | null;
      price_id: string | null;
      price_version: number | null;
      price_micro_paise: number | null;
      estimated_amount_micro_paise: number | null;
      currency: string | null;
      billable_unit: string | null;
      estimated_units: number | null;
      attempt_count: number;
      max_attempts: number;
      fencing_token: number;
      idempotency_key: string;
    },
    now: Date,
    summary: DeliveryWorkerTickSummary,
  ): Promise<void> {
    const db = adminDb();
    const deferOrSuppress = async (
      status: 'deferred' | 'suppressed' | 'cancelled' | 'failed',
      reason: string,
      nextAt?: string,
    ) => {
      await db.rpc('service_defer_or_suppress_delivery', {
        p_delivery_id: del.id,
        p_worker_id: this.workerId,
        p_fencing_token: del.fencing_token,
        p_next_status: status,
        p_reason_code: reason,
        p_next_attempt_at: nextAt ?? null,
      });
      if (status === 'deferred') summary.deferred += 1;
      else if (status === 'suppressed') summary.suppressed += 1;
      else if (status === 'cancelled') summary.cancelled += 1;
      else summary.failed += 1;
    };

    // Revalidate request cancellation.
    if (del.request_id) {
      const { data: reqRow } = await db.from('communication_requests')
        .select('status').eq('institute_id', del.institute_id).eq('id', del.request_id).maybeSingle();
      if (!reqRow || reqRow.status === 'cancelled') {
        await deferOrSuppress('cancelled', 'REQUEST_CANCELLED');
        return;
      }
    }

    // Revalidate active recipient status.
    if (del.recipient_type === 'student' && del.student_id) {
      const { data: s } = await db.from('students').select('status').eq('institute_id', del.institute_id).eq('id', del.student_id).maybeSingle();
      if (!s || s.status !== 'active') {
        await deferOrSuppress('suppressed', 'RECIPIENT_UNAVAILABLE');
        return;
      }
    } else if (del.recipient_type === 'member' && del.member_id) {
      const { data: m } = await db.from('institute_members').select('status').eq('institute_id', del.institute_id).eq('id', del.member_id).maybeSingle();
      if (!m || m.status !== 'active') {
        await deferOrSuppress('suppressed', 'RECIPIENT_UNAVAILABLE');
        return;
      }
    }

    // Revalidate institute quiet hours (deferral does NOT consume an attempt!).
    const settings = await loadSettings(del.institute_id);
    if (settings && settings.status === 'active') {
      const quietNext = quietUntil(now, settings.timezone, settings.policy.quiet_hours);
      if (quietNext && !(del.rendered_content && typeof del.rendered_content === 'object' && (del.rendered_content as Record<string, unknown>).ignore_quiet_hours_for_test === true)) {
        await deferOrSuppress('deferred', 'QUIET_HOURS', quietNext);
        return;
      }
    }

    const adapterSelection = selectDeliveryAdapter({
      channel: del.channel,
      provider: del.provider,
      ownershipModel: del.provider_ownership_model,
      isSimulated: del.is_simulated,
    });
    if (!adapterSelection.allowed) {
      await deferOrSuppress('suppressed', adapterSelection.code);
      return;
    }
    const localSmtpTest = this.dependencies.localSmtpTest;
    const localSmtpAuthorized = Boolean(localSmtpTest && process.env.NODE_ENV !== 'production'
      && del.provider === 'smtp' && del.is_simulated
      && del.institute_id === localSmtpTest.instituteId
      && del.destination_snapshot.trim().toLowerCase() === localSmtpTest.recipient.trim().toLowerCase()
      && Boolean(del.usage_reservation_id) && del.reservation_status === 'reserved'
      && await localSmtpTest.authorize({ instituteId: del.institute_id, deliveryId: del.id,
        requestId: del.request_id, recipient: del.destination_snapshot }));
    if (localSmtpTest && del.provider === 'smtp' && del.is_simulated && !localSmtpAuthorized) {
      await deferOrSuppress('suppressed', 'LOCAL_SMTP_TEST_SCOPE_REJECTED');
      return;
    }
    let resend: Extract<ManagedResendResolution, { ok: true }> | undefined;
    if (adapterSelection.adapter === 'managed_resend') {
      if (!this.config.realDispatchEnabled) {
        await deferOrSuppress('suppressed', 'REAL_DELIVERY_DISABLED');
        return;
      }
      const resolution = await (this.dependencies.resolveManagedResend ?? resolveManagedResendExecution)({
        id: del.id,
        institute_id: del.institute_id,
        request_id: del.request_id,
        request_recipient_id: del.request_recipient_id,
        request_type: del.request_type,
        request_status: del.request_status,
        request_category: del.request_category,
        channel: del.channel,
        provider: del.provider,
        provider_config_id: del.provider_config_id,
        provider_ownership_model: del.provider_ownership_model,
        sender_identity_id: del.sender_identity_id,
        recipient_type: del.recipient_type,
        student_id: del.student_id,
        member_id: del.member_id,
        guardian_slot: del.guardian_slot,
        destination_hash: del.destination_hash,
        destination_snapshot: del.destination_snapshot,
        usage_reservation_id: del.usage_reservation_id,
        reservation_status: del.reservation_status,
        reserved_allowance_units: del.reserved_allowance_units,
        reserved_credit_micro_paise: del.reserved_credit_micro_paise,
        price_id: del.price_id,
        price_version: del.price_version,
        price_micro_paise: del.price_micro_paise,
        estimated_amount_micro_paise: del.estimated_amount_micro_paise,
        currency: del.currency,
        billable_unit: del.billable_unit,
        estimated_units: del.estimated_units,
        is_simulated: del.is_simulated,
        attachment_refs: del.rendered_content && typeof del.rendered_content === 'object'
          ? (del.rendered_content as Record<string, unknown>).attachment_refs
          : [],
      });
      if (!resolution.ok) {
        await deferOrSuppress(resolution.status, resolution.reason);
        return;
      }
      resend = resolution;
    }

    // Atomic SQL recheck also locks the reservation through attempt creation.
    const guard = evaluateExecutionBillingGuard({
      isSimulated: del.is_simulated,
      ownershipModel: del.provider_ownership_model as OwnershipModel,
      usageReservationId: del.usage_reservation_id,
      realDispatchEnabled: this.config.realDispatchEnabled,
      channel: del.channel,
      provider: del.provider,
      reservationValid: Boolean(resend),
    });
    if (!guard.allowed) {
      await deferOrSuppress('suppressed', guard.code);
      return;
    }

    // Commit durable 'started' attempt record BEFORE calling adapter!
    const correlationId = `corr_${randomUUID()}`;
    const { data: startData } = resend
      ? await db.rpc('service_start_managed_resend_delivery_attempt', {
        p_delivery_id: del.id,
        p_worker_id: this.workerId,
        p_fencing_token: del.fencing_token,
        p_correlation_id: correlationId,
      })
      : await db.rpc('service_start_delivery_attempt', {
        p_delivery_id: del.id,
        p_worker_id: this.workerId,
        p_fencing_token: del.fencing_token,
        p_correlation_id: correlationId,
        p_is_simulated: del.is_simulated,
      });
    const started = startData as { started?: boolean; attempt_id?: string; attempt_number?: number } | null;
    if (!started?.started || !started.attempt_id || !started.attempt_number) {
      const reason = (startData as { reason?: string } | null)?.reason;
      if (reason && reason !== 'STALE_DELIVERY_LEASE') await deferOrSuppress('suppressed', reason);
      return;
    }

    // Execute adapter strictly OUTSIDE any database transaction/lock.
    const sendRequest = {
      deliveryId: del.id,
      instituteId: del.institute_id,
      channel: del.channel as ExternalChannel,
      provider: del.provider as ProviderId,
      providerConfigId: del.provider_config_id ?? '',
      ownershipModel: del.provider_ownership_model as OwnershipModel,
      isSimulated: del.is_simulated,
      destination: del.destination_snapshot,
      subject: del.rendered_subject,
      content: (del.rendered_content && typeof del.rendered_content === 'object' ? del.rendered_content : {}) as Record<string, unknown>,
      ...(resend?.attachments.length ? { attachments: resend.attachments } : {}),
      senderIdentityId: del.sender_identity_id,
      templateId: del.template_id,
      templateApprovalId: del.template_approval_id,
      correlationId,
      idempotencyKey: del.idempotency_key,
      timeoutMs: this.config.providerTimeoutMs,
    };
    const rawOutcome = localSmtpAuthorized && localSmtpTest
      ? await localSmtpTest.adapter.send(sendRequest, localSmtpTest.context)
      : resend
      ? await (this.dependencies.resendAdapter ?? new ResendEmailAdapter()).send({
        ...sendRequest,
        credentials: resend.credentials,
      }, resend.sender)
      : await this.simulatedAdapter.send(sendRequest);

    const classified = classifyDeliveryOutcome({
      outcome: rawOutcome,
      attemptNumber: started.attempt_number,
      maxAttempts: del.max_attempts,
      baseDelayMs: this.config.retryBaseDelayMs,
      maxDelayMs: this.config.retryMaxDelayMs,
      now,
    });

    await db.rpc('service_finish_delivery_attempt', {
      p_delivery_id: del.id,
      p_attempt_id: started.attempt_id,
      p_worker_id: this.workerId,
      p_fencing_token: del.fencing_token,
      p_attempt_status: classified.attemptStatus,
      p_delivery_status: classified.deliveryStatus,
      p_provider_message_id: classified.providerMessageId ?? null,
      p_error_code: classified.errorCode ?? null,
      p_error_message: classified.errorMessage ?? null,
      p_safe_meta: classified.safeMeta as unknown as Json,
      p_retryable: classified.retryable,
      p_uncertain: classified.uncertain,
      p_next_retry_at: classified.nextRetryAt?.toISOString() ?? null,
    });

    if (localSmtpAuthorized && del.usage_reservation_id) {
      const resolution = classified.deliveryStatus === 'provider_accepted' ? 'billable'
        : classified.deliveryStatus === 'uncertain' ? 'uncertain'
          : ['failed', 'suppressed'].includes(classified.deliveryStatus) ? 'non_billable' : null;
      if (resolution) {
        const { error } = await db.rpc('service_resolve_communication_usage_reservation', {
          p_institute_id: del.institute_id,
          p_reservation_id: del.usage_reservation_id,
          p_outcome: resolution,
          p_actual_units: resolution === 'billable' ? 1 : 0,
          p_evidence_reference: `local-smtp:${resolution}:${started.attempt_id}`,
          p_is_test: true,
        });
        if (error) logger.error({ deliveryId: del.id, instituteId: del.institute_id,
          error: error.code ?? 'ACCOUNTING_RESOLUTION_FAILED' }, 'Local SMTP test accounting resolution failed');
      }
    }

    if (classified.deliveryStatus === 'provider_accepted') summary.accepted += 1;
    else if (classified.deliveryStatus === 'delivered') summary.delivered += 1;
    else if (classified.deliveryStatus === 'retry_scheduled') summary.retryScheduled += 1;
    else if (classified.deliveryStatus === 'uncertain') summary.uncertain += 1;
    else summary.failed += 1;
  }
}
