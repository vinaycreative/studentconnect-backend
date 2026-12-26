import type { Policy } from '../settings/policy.js';

export type ReminderCategory =
  | 'enquiry_follow_up'
  | 'fee_upcoming'
  | 'fee_overdue'
  | 'assignment_deadline'
  | 'exam_schedule'
  | 'lecture_upcoming'
  | 'subscription_expiry';

export interface ReminderOccurrenceSpec {
  instituteId: string;
  category: ReminderCategory;
  resourceType: string;
  resourceId: string;
  deadlineRevision: string;
  intervalKey: string;
  occurrenceKey: string;
  scheduledFor: Date;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export function buildOccurrenceKey(input: {
  category: ReminderCategory;
  resourceType: string;
  resourceId: string;
  deadlineRevision: string;
  intervalKey: string;
}): string {
  return `${input.category}:${input.resourceType}:${input.resourceId}:v${input.deadlineRevision}:${input.intervalKey}`;
}

/**
 * Pure, deterministic, bounded reminder occurrence calculator.
 * Uses institute reminder policy from COM-BE-04; never generates unbounded future records.
 */
export function calculateReminderOccurrences(input: {
  instituteId: string;
  category: ReminderCategory;
  resourceType: string;
  resourceId: string;
  deadline: Date;
  deadlineRevision: string;
  remindersPolicy: Policy['reminders'];
  now: Date;
  maxWindowMs?: number;
  maxOccurrences?: number;
  customOffsetsHours?: { before?: number[]; atDue?: boolean; after?: number[] };
}): ReminderOccurrenceSpec[] {
  const maxWindowMs = input.maxWindowMs ?? 30 * DAY_MS;
  const maxOccurrences = Math.min(input.maxOccurrences ?? 10, 50);
  const candidates: Array<{ intervalKey: string; atMs: number }> = [];
  const deadlineMs = input.deadline.getTime();
  const windowEndMs = input.now.getTime() + maxWindowMs;

  if (input.customOffsetsHours) {
    for (const h of input.customOffsetsHours.before ?? []) {
      candidates.push({ intervalKey: `before_${h}h`, atMs: deadlineMs - h * HOUR_MS });
    }
    if (input.customOffsetsHours.atDue) {
      candidates.push({ intervalKey: 'at_due', atMs: deadlineMs });
    }
    for (const h of input.customOffsetsHours.after ?? []) {
      candidates.push({ intervalKey: `after_${h}h`, atMs: deadlineMs + h * HOUR_MS });
    }
  } else if (input.category === 'enquiry_follow_up') {
    const rule = input.remindersPolicy.enquiry_follow_up;
    if (!rule?.enabled) return [];
    if (rule.at_due) candidates.push({ intervalKey: 'at_due', atMs: deadlineMs });
  } else if (input.category === 'fee_upcoming') {
    const rule = input.remindersPolicy.fee_upcoming;
    if (!rule?.enabled) return [];
    for (const days of rule.days_before) {
      candidates.push({
        intervalKey: days === 0 ? 'on_due_date' : `before_${days}d`,
        atMs: deadlineMs - days * DAY_MS,
      });
    }
  } else if (input.category === 'fee_overdue') {
    const rule = input.remindersPolicy.fee_overdue;
    if (!rule?.enabled) return [];
    for (const days of rule.days_after) {
      candidates.push({ intervalKey: `after_${days}d`, atMs: deadlineMs + days * DAY_MS });
    }
  } else if (input.category === 'assignment_deadline') {
    const rule = input.remindersPolicy.assignment_deadline;
    if (!rule?.enabled) return [];
    for (const hours of rule.hours_before) {
      candidates.push({ intervalKey: `before_${hours}h`, atMs: deadlineMs - hours * HOUR_MS });
    }
  } else if (input.category === 'exam_schedule') {
    const rule = input.remindersPolicy.exam_schedule;
    if (!rule?.enabled) return [];
    candidates.push({ intervalKey: `before_${rule.hours_before}h`, atMs: deadlineMs - rule.hours_before * HOUR_MS });
  } else {
    // Categories without an approved COM-BE-04 policy rule do not auto-generate occurrences.
    return [];
  }

  return candidates
    .filter((c) => c.atMs <= windowEndMs)
    .sort((a, b) => a.atMs - b.atMs)
    .slice(0, maxOccurrences)
    .map((c) => ({
      instituteId: input.instituteId,
      category: input.category,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      deadlineRevision: input.deadlineRevision,
      intervalKey: c.intervalKey,
      occurrenceKey: buildOccurrenceKey({
        category: input.category,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        deadlineRevision: input.deadlineRevision,
        intervalKey: c.intervalKey,
      }),
      scheduledFor: new Date(c.atMs),
    }));
}
