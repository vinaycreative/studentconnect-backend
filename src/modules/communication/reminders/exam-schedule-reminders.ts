import { adminDb } from '../../../config/db.js';
import type { DomainReminderHandler, ReminderCandidateResource } from '../scheduler/reminder-registry.js';
import type { ReminderOccurrenceSpec } from '../scheduler/reminder-engine.js';
import type { Channel } from '../settings/policy.js';

type CandidateRow = {
  institute_id: string;
  exam_id: string;
  starts_at: string;
  deadline_revision: string;
};

class ExamScheduleReminderHandler implements DomainReminderHandler {
  readonly category = 'exam_schedule' as const;

  async listDueResources(input: { now: Date; limit: number }): Promise<ReminderCandidateResource[]> {
    const { data, error } = await adminDb().rpc('service_list_exam_reminder_candidates' as never, {
      p_batch_size: input.limit,
    } as never);
    if (error) throw new Error(`Examination reminder lookup failed (${error.code ?? 'DB_ERROR'})`);
    return ((data ?? []) as unknown as CandidateRow[]).map((row) => ({
      instituteId: row.institute_id,
      resourceType: 'academic_exam',
      resourceId: row.exam_id,
      deadline: new Date(row.starts_at),
      deadlineRevision: row.deadline_revision,
    }));
  }

  async revalidate(input: { occurrence: ReminderOccurrenceSpec; now: Date }) {
    const { data, error } = await adminDb().rpc('service_revalidate_exam_reminder' as never, {
      p_institute_id: input.occurrence.instituteId,
      p_exam_id: input.occurrence.resourceId,
      p_deadline_revision: input.occurrence.deadlineRevision,
      p_interval_key: input.occurrence.intervalKey,
      p_scheduled_for: input.occurrence.scheduledFor.toISOString(),
    } as never);
    if (error) throw new Error(`Examination reminder eligibility failed (${error.code ?? 'DB_ERROR'})`);
    const result = data as unknown as { relevant: boolean; reason_code: string | null } | null;
    if (!result?.relevant) return { relevant: false as const, reasonCode: result?.reason_code ?? 'EXAM_INELIGIBLE' };
    return { relevant: true as const, channels: ['in_app'] as Channel[], title: 'Examination reminder', message: 'An examination is approaching.' };
  }

  async recordOccurrence(input: { occurrence: ReminderOccurrenceSpec }): Promise<boolean> {
    const { data, error } = await adminDb().rpc('service_record_exam_reminder_occurrence' as never, {
      p_institute_id: input.occurrence.instituteId,
      p_exam_id: input.occurrence.resourceId,
      p_deadline_revision: input.occurrence.deadlineRevision,
      p_interval_key: input.occurrence.intervalKey,
      p_occurrence_key: input.occurrence.occurrenceKey,
      p_scheduled_for: input.occurrence.scheduledFor.toISOString(),
    } as never);
    if (error) throw new Error(`Examination reminder publication failed (${error.code ?? 'DB_ERROR'})`);
    return data === true;
  }
}

export function registerExamScheduleReminderHandler(registry: { register(handler: DomainReminderHandler): void }): void {
  registry.register(new ExamScheduleReminderHandler());
}
