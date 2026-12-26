import { adminDb } from '../../../config/db.js';
import { zonedCalendarDate } from '../scheduler/reminder-engine.js';
import type { DomainReminderHandler, ReminderCandidateResource } from '../scheduler/reminder-registry.js';
import type { ReminderCategory, ReminderOccurrenceSpec } from '../scheduler/reminder-engine.js';
import type { Channel } from '../settings/policy.js';

type CandidateRow = {
  institute_id: string;
  installment_id: string;
  due_date: string;
  deadline_revision: string;
  timezone: string;
};

type FeeReminderCategory = Extract<ReminderCategory, 'fee_upcoming' | 'fee_overdue'>;

class FeeInstallmentReminderHandler implements DomainReminderHandler {
  constructor(readonly category: FeeReminderCategory) {}

  async listDueResources(input: { now: Date; limit: number }): Promise<ReminderCandidateResource[]> {
    const { data, error } = await adminDb().rpc('service_list_fee_installment_reminder_candidates' as never, {
      p_category: this.category,
      p_batch_size: input.limit,
    } as never);
    if (error) throw new Error(`Fee reminder candidate lookup failed (${error.code ?? 'DB_ERROR'})`);
    return ((data ?? []) as unknown as CandidateRow[]).map((row) => {
      const date = row.due_date.slice(0, 10);
      const year = Number(date.slice(0, 4));
      const month = Number(date.slice(5, 7));
      const day = Number(date.slice(8, 10));
      return {
        instituteId: row.institute_id,
        resourceType: 'fee_installment',
        resourceId: row.installment_id,
        deadline: zonedCalendarDate({ year, month, day }, row.timezone),
        deadlineRevision: row.deadline_revision,
      };
    });
  }

  async revalidate(input: { occurrence: ReminderOccurrenceSpec; now: Date }) {
    const { data, error } = await adminDb().rpc('service_revalidate_fee_installment_reminder' as never, {
      p_institute_id: input.occurrence.instituteId,
      p_installment_id: input.occurrence.resourceId,
      p_category: input.occurrence.category,
      p_deadline_revision: input.occurrence.deadlineRevision,
      p_interval_key: input.occurrence.intervalKey,
    } as never);
    if (error) throw new Error(`Fee reminder eligibility check failed (${error.code ?? 'DB_ERROR'})`);
    const result = data as unknown as { relevant: boolean; reason_code: string | null } | null;
    if (!result?.relevant) return { relevant: false as const, reasonCode: result?.reason_code ?? 'INSTALLMENT_INELIGIBLE' };
    return {
      relevant: true as const,
      channels: ['in_app'] as Channel[],
      title: 'Fee installment reminder',
      message: 'A fee installment reminder is due.',
    };
  }

  async recordOccurrence(input: { occurrence: ReminderOccurrenceSpec }): Promise<boolean> {
    const { data, error } = await adminDb().rpc('service_record_fee_installment_reminder_occurrence' as never, {
      p_institute_id: input.occurrence.instituteId,
      p_installment_id: input.occurrence.resourceId,
      p_category: input.occurrence.category,
      p_deadline_revision: input.occurrence.deadlineRevision,
      p_interval_key: input.occurrence.intervalKey,
      p_occurrence_key: input.occurrence.occurrenceKey,
      p_scheduled_for: input.occurrence.scheduledFor.toISOString(),
    } as never);
    if (error) throw new Error(`Fee reminder occurrence publish failed (${error.code ?? 'DB_ERROR'})`);
    return data === true;
  }
}

export function registerFeeInstallmentReminderHandlers(
  registry: { register(handler: DomainReminderHandler): void },
): void {
  registry.register(new FeeInstallmentReminderHandler('fee_upcoming'));
  registry.register(new FeeInstallmentReminderHandler('fee_overdue'));
}
