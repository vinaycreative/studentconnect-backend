import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { CommunicationHandlerRegistry } from '../worker/handler-registry.js';

const academicPayload = z.object({
  source: z.literal('system'),
  revision: z.number().int().min(0).max(2_147_483_647).optional(),
  reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/).optional(),
}).strict();

export function registerAcademicCommunicationHandlers(registry: CommunicationHandlerRegistry): void {
  const types = [
    'attendance.absence_finalized', 'attendance.corrected',
    'academic.lecture_rescheduled', 'academic.lecture_cancelled', 'academic.holiday_changed',
    'academic.material_published', 'academic.assignment_published', 'academic.assignment_approaching', 'academic.assignment_deadline_changed', 'academic.assignment_evaluated',
    'exam.scheduled', 'exam.approaching', 'exam.schedule_changed', 'exam.cancelled', 'exam.results_published', 'exam.results_corrected',
    'ranking.published', 'reward.status_changed',
  ] as const;
  for (const eventType of types) {
    registry.register(eventType, 1, academicPayload, async (event, context) => {
      const { data, error } = await adminDb().rpc('service_handle_academic_communication_event' as never, {
        p_event_id: event.id,
        p_worker_id: context.workerId,
        p_fencing_token: event.fencing_token,
      } as never).abortSignal(context.signal);
      if (error) throw new Error(`Academic communication event failed (${error.code ?? 'DB_ERROR'})`);
      return data ? { kind: 'completed_atomically' } : { kind: 'retryable_failure', code: 'STALE_EVENT_LEASE' };
    });
  }
}
