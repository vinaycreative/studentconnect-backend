import { adminDb } from '../../../config/db.js';
import type { DomainReminderHandler, ReminderCandidateResource } from '../scheduler/reminder-registry.js';
import type { ReminderOccurrenceSpec } from '../scheduler/reminder-engine.js';
import type { Channel } from '../settings/policy.js';

type Candidate = { institute_id: string; subscription_id: string; ends_at: string; deadline_revision: string };

class SubscriptionExpiryReminderHandler implements DomainReminderHandler {
  readonly category = 'subscription_expiry' as const;

  async listDueResources(input: { now: Date; limit: number }): Promise<ReminderCandidateResource[]> {
    const { data, error } = await adminDb().rpc('service_list_subscription_reminder_candidates' as never,
      { p_batch_size: input.limit } as never);
    if (error) throw new Error(`Subscription reminder lookup failed (${error.code ?? 'DB_ERROR'})`);
    return ((data ?? []) as unknown as Candidate[]).map(row => ({
      instituteId: row.institute_id, resourceType: 'platform_subscription',
      resourceId: row.subscription_id, deadline: new Date(row.ends_at), deadlineRevision: row.deadline_revision,
    }));
  }

  async revalidate(input: { occurrence: ReminderOccurrenceSpec; now: Date }) {
    const { data, error } = await adminDb().rpc('service_revalidate_subscription_reminder' as never, {
      p_institute_id: input.occurrence.instituteId,
      p_subscription_id: input.occurrence.resourceId,
      p_deadline_revision: input.occurrence.deadlineRevision,
      p_interval_key: input.occurrence.intervalKey,
    } as never);
    if (error) throw new Error(`Subscription reminder eligibility failed (${error.code ?? 'DB_ERROR'})`);
    const result = data as unknown as { relevant: boolean; reason_code?: string } | null;
    if (!result?.relevant) return { relevant: false as const, reasonCode: result?.reason_code ?? 'SUBSCRIPTION_INELIGIBLE' };
    return { relevant: true as const, channels: ['in_app'] as Channel[],
      title: 'Subscription expiry reminder', message: 'Your subscription is approaching its expiry.' };
  }

  async recordOccurrence(input: { occurrence: ReminderOccurrenceSpec }): Promise<boolean> {
    const { data, error } = await adminDb().rpc('service_record_subscription_reminder_occurrence' as never, {
      p_institute_id: input.occurrence.instituteId,
      p_subscription_id: input.occurrence.resourceId,
      p_deadline_revision: input.occurrence.deadlineRevision,
      p_interval_key: input.occurrence.intervalKey,
      p_occurrence_key: input.occurrence.occurrenceKey,
      p_scheduled_for: input.occurrence.scheduledFor.toISOString(),
    } as never);
    if (error) throw new Error(`Subscription reminder publication failed (${error.code ?? 'DB_ERROR'})`);
    return data === true;
  }
}

export function registerSubscriptionExpiryReminderHandler(registry: { register(handler: DomainReminderHandler): void }) {
  registry.register(new SubscriptionExpiryReminderHandler());
}
