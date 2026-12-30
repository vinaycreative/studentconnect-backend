import { randomUUID } from 'node:crypto';
import { adminDb } from '../../../config/db.js';
import { logger } from '../../../shared/logger.js';
import type { Json } from '../../../types/supabase.js';
import { publishAnnouncement } from '../announcements/announcements.service.js';
import type { AudienceActor } from '../announcements/audience.service.js';
import {
  buildRequestSnapshotForExecution,
  loadRequestExecutionRow,
  prepareScheduledManagedEmail,
} from '../requests/requests.service.js';
import type { ManualAudienceActor } from '../requests/targeting.js';
import { quietUntil } from '../settings/eligibility.service.js';
import type { Channel } from '../settings/policy.js';
import { loadSettings } from '../settings/settings.service.js';
import type { CommunicationSchedulerConfig } from './config.js';
import { calculateReminderOccurrences } from './reminder-engine.js';
import { ReminderHandlerRegistry } from './reminder-registry.js';

export type SchedulerTickSummary = {
  announcementsClaimed: number;
  announcementsPublished: number;
  announcementsFailed: number;
  requestsClaimed: number;
  requestsQueued: number;
  requestsDeferred: number;
  requestsFailed: number;
  remindersEvaluated: number;
  remindersSuppressed: number;
  remindersDeferred: number;
  remindersRecorded: number;
  missedRecovered: number;
};

async function resolveCurrentMemberActor(
  instituteId: string,
  memberId: string,
): Promise<ManualAudienceActor | null> {
  const db = adminDb();
  const [{ data: inst }, { data: member }] = await Promise.all([
    db.from('institutes').select('owner_member_id,status').eq('id', instituteId).maybeSingle(),
    db.from('institute_members')
      .select('id,status,branch_access_type')
      .eq('institute_id', instituteId)
      .eq('id', memberId)
      .maybeSingle(),
  ]);
  if (!inst || inst.status !== 'active' || !member || member.status !== 'active') return null;

  const isOwner = inst.owner_member_id === member.id;
  let accessibleBranchIds: string[] = [];
  if (!isOwner && member.branch_access_type !== 'all') {
    const { data: branches } = await db.from('institute_member_branches')
      .select('branch_id').eq('institute_id', instituteId).eq('member_id', member.id);
    accessibleBranchIds = (branches ?? []).map((b) => b.branch_id);
  }

  let canReadEnquiries = isOwner;
  if (!isOwner) {
    const { data: roleRows } = await db.from('institute_member_roles')
      .select('role_id').eq('institute_id', instituteId).eq('member_id', member.id);
    const roleIds = (roleRows ?? []).map((r) => r.role_id);
    if (roleIds.length > 0) {
      const { data: perms } = await db.from('institute_role_permissions')
        .select('institute_permissions!inner(key)')
        .eq('institute_id', instituteId)
        .in('role_id', roleIds);
      const keys = new Set((perms ?? []).map((p) => {
        const rel = p.institute_permissions as unknown as { key: string } | null;
        return rel?.key ?? '';
      }));
      canReadEnquiries = keys.has('student.enquiries.read') || keys.has('student.enquiries.manage');
    }
  }

  return {
    instituteId,
    memberId: member.id,
    isOwner,
    branchAccessType: isOwner || member.branch_access_type === 'all' ? 'all' : 'selected',
    accessibleBranchIds,
    canReadEnquiries,
  };
}

/**
 * Bounded multi-instance-safe scheduler reusing PostgreSQL SKIP LOCKED leases,
 * existing announcement publication, request submission, quiet-hours evaluation,
 * and shared_outbox_events. No external provider calls occur here.
 */
export class CommunicationScheduler {
  readonly schedulerId: string;
  private running = false;
  private stopRequested = false;
  private timer: NodeJS.Timeout | null = null;
  private activeTick: Promise<SchedulerTickSummary> | null = null;

  constructor(
    private readonly config: CommunicationSchedulerConfig,
    private readonly reminderRegistry: ReminderHandlerRegistry = new ReminderHandlerRegistry(),
    private readonly clock: () => Date = () => new Date(),
  ) {
    this.schedulerId = `scheduler-${randomUUID()}`;
  }

  async runTick(): Promise<SchedulerTickSummary> {
    if (this.activeTick) {
      return this.activeTick;
    }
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
        const summary = await this.runTick();
        if (summary.announcementsClaimed > 0 || summary.requestsClaimed > 0 || summary.remindersEvaluated > 0) {
          logger.info({ schedulerId: this.schedulerId, ...summary }, 'Communication scheduler tick completed');
        }
      } catch (err) {
        logger.error({ schedulerId: this.schedulerId, err: err instanceof Error ? err.message : 'UNKNOWN' }, 'Communication scheduler tick failed');
      } finally {
        if (!this.stopRequested) {
          this.timer = setTimeout(() => { void loop(); }, this.config.intervalMs);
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

  private async executeTick(): Promise<SchedulerTickSummary> {
    const startedAt = Date.now();
    const summary: SchedulerTickSummary = {
      announcementsClaimed: 0, announcementsPublished: 0, announcementsFailed: 0,
      requestsClaimed: 0, requestsQueued: 0, requestsDeferred: 0, requestsFailed: 0,
      remindersEvaluated: 0, remindersSuppressed: 0, remindersDeferred: 0, remindersRecorded: 0,
      missedRecovered: 0,
    };
    const db = adminDb();
    const now = this.clock();

    // 1. Due scheduled announcements -> reuse COM-BE-05 publishAnnouncement()
    const { data: dueAnns } = await db.rpc('service_claim_due_scheduled_announcements', {
      p_scheduler_id: this.schedulerId,
      p_batch_size: this.config.batchSize,
      p_lease_seconds: this.config.leaseSeconds,
    });
    for (const row of dueAnns ?? []) {
      summary.announcementsClaimed += 1;
      if (now.getTime() - new Date(row.scheduled_at).getTime() > 60_000) summary.missedRecovered += 1;
      try {
        const actor = await resolveCurrentMemberActor(row.institute_id, row.updated_by || row.created_by);
        if (!actor) {
          await db.rpc('service_release_scheduled_announcement', {
            p_institute_id: row.institute_id, p_announcement_id: row.id,
            p_scheduler_id: this.schedulerId, p_fencing_token: row.fencing_token,
          });
          summary.announcementsFailed += 1;
          continue;
        }
        await publishAnnouncement(actor as AudienceActor, row.id, {
          source: 'system',
          idempotencyKey: `announcement:${row.id}:sched:${row.revision}`,
          now,
        });
        summary.announcementsPublished += 1;
      } catch (err) {
        logger.warn({
          schedulerId: this.schedulerId,
          instituteId: row.institute_id,
          announcementId: row.id,
          error: err instanceof Error ? err.message : 'PUBLISH_FAILED',
        }, 'Scheduled announcement execution failed');
        await db.rpc('service_release_scheduled_announcement', {
          p_institute_id: row.institute_id, p_announcement_id: row.id,
          p_scheduler_id: this.schedulerId, p_fencing_token: row.fencing_token,
        });
        summary.announcementsFailed += 1;
      }
    }

    // 2. Due scheduled individual & bulk communication requests
    const { data: dueReqs } = await db.rpc('service_claim_due_scheduled_requests', {
      p_scheduler_id: this.schedulerId,
      p_batch_size: this.config.batchSize,
      p_lease_seconds: this.config.leaseSeconds,
    });
    for (const row of dueReqs ?? []) {
      summary.requestsClaimed += 1;
      if (now.getTime() - new Date(row.deferred_until ?? row.scheduled_at).getTime() > 60_000) {
        summary.missedRecovered += 1;
      }
      try {
        const settings = await loadSettings(row.institute_id);
        const actor = row.created_by_member_id
          ? await resolveCurrentMemberActor(row.institute_id, row.created_by_member_id)
          : null;
        if (!settings || settings.status !== 'active' || !actor) {
          await db.rpc('service_finalize_scheduled_request', {
            p_institute_id: row.institute_id, p_request_id: row.id,
            p_scheduler_id: this.schedulerId, p_fencing_token: row.fencing_token,
            p_expected_schedule_revision: row.schedule_revision,
            p_recipients: [] as unknown as Json, p_counts: {} as unknown as Json,
            p_next_status: 'failed', p_enqueue_outbox: false,
          });
          summary.requestsFailed += 1;
          continue;
        }

        const reqRow = await loadRequestExecutionRow(row.institute_id, row.id);
        if (!reqRow) {
          summary.requestsFailed += 1;
          continue;
        }

        // Quiet hours apply to external channels only, never in-app-only requests (COM-BE-27).
        const hasExternalChannel = (reqRow.channels as Channel[]).some((c) => c !== 'in_app');
        const nextAllowedIso = hasExternalChannel
          ? quietUntil(now, settings.timezone, settings.policy.quiet_hours)
          : null;
        if (nextAllowedIso) {
          await db.rpc('service_finalize_scheduled_request', {
            p_institute_id: row.institute_id, p_request_id: row.id,
            p_scheduler_id: this.schedulerId, p_fencing_token: row.fencing_token,
            p_expected_schedule_revision: row.schedule_revision,
            p_recipients: [] as unknown as Json, p_counts: {} as unknown as Json,
            p_next_status: 'scheduled', p_enqueue_outbox: false,
            p_deferred_until: nextAllowedIso,
          });
          summary.requestsDeferred += 1;
          continue;
        }

        const built = await buildRequestSnapshotForExecution(actor, reqRow, now);
        const hasInApp = (reqRow.channels as Channel[]).includes('in_app');
        const pendingInApp = built.snapshotRecipients.filter((r) => r.processing_status === 'pending').length;
        const enqueueOutbox = hasInApp && pendingInApp > 0;
        const hasManagedEmail = reqRow.channels.includes('email') && !reqRow.external_simulation_only;
        const nextStatus = enqueueOutbox
          ? 'queued'
          : hasManagedEmail
            ? 'published'
          : reqRow.external_simulation_only
            ? 'submitted'
            : 'failed';

        const { data: fin } = await db.rpc('service_finalize_scheduled_request', {
          p_institute_id: row.institute_id, p_request_id: row.id,
          p_scheduler_id: this.schedulerId, p_fencing_token: row.fencing_token,
          p_expected_schedule_revision: row.schedule_revision,
          p_recipients: built.snapshotRecipients as unknown as Json,
          p_counts: built.counts as unknown as Json,
          p_next_status: nextStatus,
          p_enqueue_outbox: enqueueOutbox,
        });
        const applied = (fin as { applied?: boolean } | null)?.applied;
        if (applied) {
          summary.requestsQueued += 1;
          if (built.emailDelivery) {
            try {
              await prepareScheduledManagedEmail(row.institute_id, row.id, built.emailDelivery);
            } catch (error) {
              logger.warn({ schedulerId: this.schedulerId, instituteId: row.institute_id, requestId: row.id,
                error: error instanceof Error ? error.message : 'SCHEDULED_EMAIL_PREPARATION_FAILED' },
              'Scheduled managed email preparation deferred for recovery');
            }
          }
        }
      } catch (err) {
        logger.warn({
          schedulerId: this.schedulerId,
          instituteId: row.institute_id,
          requestId: row.id,
          error: err instanceof Error ? err.message : 'EXECUTION_FAILED',
        }, 'Scheduled communication request execution failed');
        summary.requestsFailed += 1;
      }
    }

    // Recover crashes after request finalization but before email delivery generation/reservation.
    const { data: pendingScheduledEmails, error: pendingEmailError } = await db.from('communication_requests')
      .select('id,institute_id,created_by_member_id')
      .in('status', ['published', 'processing', 'partially_completed', 'completed'])
      .not('scheduled_at', 'is', null).not('executed_at', 'is', null)
      .filter('channels', 'cs', '["email"]').eq('external_simulation_only', false)
      .order('executed_at', { ascending: true }).limit(this.config.batchSize);
    if (pendingEmailError) throw new Error('Scheduled email recovery lookup failed (' + (pendingEmailError.code ?? 'DB_ERROR') + ')');
    for (const scheduled of pendingScheduledEmails ?? []) {
      try {
        const actor = scheduled.created_by_member_id
          ? await resolveCurrentMemberActor(scheduled.institute_id, scheduled.created_by_member_id) : null;
        const reqRow = await loadRequestExecutionRow(scheduled.institute_id, scheduled.id);
        if (!actor || !reqRow) continue;
        const built = await buildRequestSnapshotForExecution(actor, reqRow, now);
        if (built.emailDelivery) await prepareScheduledManagedEmail(scheduled.institute_id, scheduled.id, built.emailDelivery);
      } catch (error) {
        logger.warn({ schedulerId: this.schedulerId, instituteId: scheduled.institute_id, requestId: scheduled.id,
          error: error instanceof Error ? error.message : 'SCHEDULED_EMAIL_RECOVERY_FAILED' },
        'Scheduled managed email recovery attempt failed');
      }
    }

    // Close due subscription periods through the existing owner lifecycle before evaluating notices.
    const lifecycle = await db.rpc('service_sync_due_subscription_lifecycles' as never,
      { p_batch_size: this.config.batchSize } as never);
    if (lifecycle.error) throw new Error(`Subscription lifecycle sync failed (${lifecycle.error.code ?? 'DB_ERROR'})`);

    // 3. Domain reminder framework evaluation
    for (const category of this.reminderRegistry.listCategories()) {
      const handler = this.reminderRegistry.get(category)!;
      const resources = await handler.listDueResources({ now, limit: this.config.batchSize });
      for (const res of resources) {
        try {
          const settings = await loadSettings(res.instituteId);
          if (!settings || settings.status !== 'active') continue;
          const occurrences = calculateReminderOccurrences({
            instituteId: res.instituteId,
            category,
            resourceType: res.resourceType,
            resourceId: res.resourceId,
            deadline: res.deadline,
            deadlineRevision: res.deadlineRevision,
            remindersPolicy: settings.policy.reminders,
            now,
            timezone: settings.timezone,
            maxWindowMs: category === 'fee_upcoming' || category === 'fee_overdue' ? 120 * 24 * 60 * 60 * 1000 : undefined,
          });
          for (const occ of occurrences) {
            if (occ.scheduledFor.getTime() > now.getTime()) continue;
            summary.remindersEvaluated += 1;
            // Insert occurrence idempotently first (dedup across concurrent schedulers).
            const { data: existing } = await db.from('communication_reminder_occurrences')
              .select('id,status').eq('institute_id', occ.instituteId).eq('occurrence_key', occ.occurrenceKey).maybeSingle();
            if (existing && existing.status !== 'deferred') continue;

            const reval = await handler.revalidate({ occurrence: occ, now });
            if (!reval.relevant) {
              await db.from('communication_reminder_occurrences').upsert({
                institute_id: occ.instituteId, reminder_category: occ.category,
                resource_type: occ.resourceType, resource_id: occ.resourceId,
                deadline_revision: occ.deadlineRevision, interval_key: occ.intervalKey,
                occurrence_key: occ.occurrenceKey, scheduled_for: occ.scheduledFor.toISOString(),
                status: 'suppressed', reason_code: reval.reasonCode,
              }, { onConflict: 'institute_id,occurrence_key' });
              summary.remindersSuppressed += 1;
              continue;
            }

            // Quiet hours apply to external channels only, never in-app-only reminders (COM-BE-27).
            const quietNext = reval.channels.some((c) => c !== 'in_app')
              ? quietUntil(now, settings.timezone, settings.policy.quiet_hours)
              : null;
            if (quietNext) {
              await db.from('communication_reminder_occurrences').upsert({
                institute_id: occ.instituteId, reminder_category: occ.category,
                resource_type: occ.resourceType, resource_id: occ.resourceId,
                deadline_revision: occ.deadlineRevision, interval_key: occ.intervalKey,
                occurrence_key: occ.occurrenceKey, scheduled_for: occ.scheduledFor.toISOString(),
                status: 'deferred', reason_code: 'QUIET_HOURS', deferred_until: quietNext,
              }, { onConflict: 'institute_id,occurrence_key' });
              summary.remindersDeferred += 1;
              continue;
            }

            if (handler.recordOccurrence) {
              const recorded = await handler.recordOccurrence({ occurrence: occ });
              if (recorded) summary.remindersRecorded += 1;
              else summary.remindersSuppressed += 1;
              continue;
            }

            await db.from('communication_reminder_occurrences').upsert({
              institute_id: occ.instituteId, reminder_category: occ.category,
              resource_type: occ.resourceType, resource_id: occ.resourceId,
              deadline_revision: occ.deadlineRevision, interval_key: occ.intervalKey,
              occurrence_key: occ.occurrenceKey, scheduled_for: occ.scheduledFor.toISOString(),
              status: 'queued', reason_code: 'READY_FOR_DISPATCH', deferred_until: null,
            }, { onConflict: 'institute_id,occurrence_key' });
            summary.remindersRecorded += 1;
          }
        } catch (err) {
          logger.warn({
            schedulerId: this.schedulerId,
            instituteId: res.instituteId,
            category,
            resourceType: res.resourceType,
            resourceId: res.resourceId,
            error: err instanceof Error ? err.message : 'REMINDER_EVALUATION_FAILED',
          }, 'Reminder evaluation failed for institute resource');
        }
      }
    }

    logger.debug({ schedulerId: this.schedulerId, durationMs: Date.now() - startedAt, ...summary }, 'Scheduler tick finished');
    return summary;
  }
}
