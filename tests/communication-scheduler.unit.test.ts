import { describe, expect, it } from 'vitest';
import { parseCommunicationSchedulerConfig } from '../src/modules/communication/scheduler/config.js';
import {
  buildOccurrenceKey,
  calculateReminderOccurrences,
  zonedCalendarDate,
} from '../src/modules/communication/scheduler/reminder-engine.js';
import { ReminderHandlerRegistry } from '../src/modules/communication/scheduler/reminder-registry.js';
import { DEFAULT_REMINDER_POLICIES } from '../src/modules/communication/settings/policy.js';

const INST = '11111111-1111-4111-8111-111111111111';
const RES = '22222222-2222-4222-8222-222222222222';

describe('COM-BE-10 scheduler & reminder framework unit tests', () => {
  it('uses explicit subscription offsets and changes occurrence keys when expiry changes', () => {
    const policy = { subscription_expiry: DEFAULT_REMINDER_POLICIES.subscription_expiry };
    const input = { instituteId: INST, category: 'subscription_expiry' as const,
      resourceType: 'platform_subscription', resourceId: RES, deadlineRevision: '1',
      deadline: new Date('2027-01-08T08:00:00Z'), now: new Date('2027-01-01T08:00:00Z'), remindersPolicy: policy };
    const occurrences = calculateReminderOccurrences(input);
    expect(occurrences.map(o => o.intervalKey)).toEqual(['before_7d', 'before_1d']);
    expect(calculateReminderOccurrences({ ...input, remindersPolicy: {
      subscription_expiry: { ...policy.subscription_expiry!, enabled: false },
    } })).toEqual([]);
    expect(calculateReminderOccurrences({ ...input, deadlineRevision: '2' })[0]?.occurrenceKey)
      .not.toBe(occurrences[0]?.occurrenceKey);
  });
  it('calculates before, on-due, and after-deadline reminder occurrences deterministically and bounded', () => {
    const now = new Date('2026-12-26T08:00:00Z');
    const deadline = new Date('2026-12-30T08:00:00Z');

    const upcoming = calculateReminderOccurrences({
      instituteId: INST,
      category: 'fee_upcoming',
      resourceType: 'fee_installment',
      resourceId: RES,
      deadline,
      deadlineRevision: '1',
      remindersPolicy: {
        fee_upcoming: { enabled: true, recipients: ['student'], channels: ['in_app'], days_before: [3, 0] },
      },
      now,
    });
    expect(upcoming.map((o) => o.intervalKey)).toEqual(['before_3d', 'on_due_date']);
    expect(upcoming[0]!.occurrenceKey).toBe(buildOccurrenceKey({
      category: 'fee_upcoming', resourceType: 'fee_installment', resourceId: RES, deadlineRevision: '1', intervalKey: 'before_3d',
    }));

    const overdue = calculateReminderOccurrences({
      instituteId: INST,
      category: 'fee_overdue',
      resourceType: 'fee_installment',
      resourceId: RES,
      deadline,
      deadlineRevision: '2',
      remindersPolicy: {
        fee_overdue: { enabled: true, recipients: ['student'], channels: ['in_app'], days_after: [1, 7] },
      },
      now,
    });
    expect(overdue.map((o) => o.intervalKey)).toEqual(['after_1d', 'after_7d']);
    expect(overdue[0]!.occurrenceKey).not.toBe(upcoming[0]!.occurrenceKey);

    // Disabled policy emits nothing
    const disabled = calculateReminderOccurrences({
      instituteId: INST,
      category: 'fee_upcoming',
      resourceType: 'fee_installment',
      resourceId: RES,
      deadline,
      deadlineRevision: '1',
      remindersPolicy: {
        fee_upcoming: { enabled: false, recipients: ['student'], channels: ['in_app'], days_before: [3] },
      },
      now,
    });
    expect(disabled).toEqual([]);

    // Window bound caps far-future occurrences
    const bounded = calculateReminderOccurrences({
      instituteId: INST,
      category: 'fee_upcoming',
      resourceType: 'fee_installment',
      resourceId: RES,
      deadline: new Date('2027-06-01T08:00:00Z'),
      deadlineRevision: '1',
      remindersPolicy: {
        fee_upcoming: { enabled: true, recipients: ['student'], channels: ['in_app'], days_before: [30, 7, 0] },
      },
      now,
      maxWindowMs: 5 * 24 * 3_600_000,
    });
    expect(bounded).toEqual([]);
  });

  it('defaults scheduler to disabled and enforces duplicate-free handler registration', () => {
    const cfg = parseCommunicationSchedulerConfig({});
    expect(cfg.enabled).toBe(false);
    expect(cfg.batchSize).toBe(20);
    expect(parseCommunicationSchedulerConfig({ batchSize: '', intervalMs: '' })).toMatchObject({ batchSize: 20, intervalMs: 15000 });

    const registry = new ReminderHandlerRegistry();
    const dummy = {
      category: 'enquiry_follow_up' as const,
      listDueResources: async () => [],
      revalidate: async () => ({ relevant: false as const, reasonCode: 'COMPLETED' }),
    };
    registry.register(dummy);
    expect(registry.listCategories()).toEqual(['enquiry_follow_up']);
    expect(() => registry.register(dummy)).toThrow();
  });

  it('calculates fee reminder offsets by institute-local calendar day across DST', () => {
    const timezone = 'America/New_York';
    const deadline = zonedCalendarDate({ year: 2026, month: 3, day: 10 }, timezone);
    const now = new Date('2026-03-07T17:00:00Z');
    const occurrences = calculateReminderOccurrences({
      instituteId: INST,
      category: 'fee_upcoming',
      resourceType: 'fee_installment',
      resourceId: RES,
      deadline,
      deadlineRevision: '3',
      remindersPolicy: {
        fee_upcoming: { enabled: true, recipients: ['student'], channels: ['in_app'], days_before: [2] },
      },
      now,
      timezone,
    });
    expect(occurrences).toHaveLength(1);
    expect(new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(occurrences[0]!.scheduledFor)).toBe('2026-03-08');
  });

  it('uses the configured COM-BE-04 examination reminder lead time', () => {
    const now = new Date('2026-04-01T10:00:00Z');
    const deadline = new Date('2026-04-03T10:00:00Z');
    const occurrences = calculateReminderOccurrences({
      instituteId: INST,
      category: 'exam_schedule',
      resourceType: 'academic_exam',
      resourceId: RES,
      deadline,
      deadlineRevision: 'exam-revision',
      remindersPolicy: { exam_schedule: { enabled: true, recipients: ['student'], channels: ['in_app'], hours_before: 24 } },
      now,
    });
    expect(occurrences.map((occurrence) => occurrence.intervalKey)).toEqual(['before_24h']);
    expect(occurrences[0]?.scheduledFor.toISOString()).toBe('2026-04-02T10:00:00.000Z');
  });

  it('uses COM-BE-30 default fee and exam reminder schedules with bounded overdue offsets', () => {
    const timezone = 'Asia/Kolkata';
    const deadline = zonedCalendarDate({ year: 2026, month: 5, day: 10 }, timezone);
    const now = zonedCalendarDate({ year: 2026, month: 5, day: 20 }, timezone);

    const upcoming = calculateReminderOccurrences({
      instituteId: INST,
      category: 'fee_upcoming',
      resourceType: 'fee_installment',
      resourceId: RES,
      deadline,
      deadlineRevision: '10',
      remindersPolicy: DEFAULT_REMINDER_POLICIES,
      now,
      timezone,
      maxWindowMs: 120 * 24 * 3_600_000,
    });
    const overdue = calculateReminderOccurrences({
      instituteId: INST,
      category: 'fee_overdue',
      resourceType: 'fee_installment',
      resourceId: RES,
      deadline,
      deadlineRevision: '10',
      remindersPolicy: DEFAULT_REMINDER_POLICIES,
      now,
      timezone,
      maxWindowMs: 120 * 24 * 3_600_000,
    });

    expect(upcoming.map((o) => o.intervalKey)).toEqual(['before_3d', 'on_due_date']);
    expect(overdue.map((o) => o.intervalKey)).toEqual(['after_3d', 'after_6d', 'after_9d', 'after_12d', 'after_15d']);
    // Maximum 7 automatic reminders per installment under default schedules.
    expect(upcoming.length + overdue.length).toBe(7);
    // Unconfigured offsets and offsets past day 15 are never emitted.
    expect(overdue.map((o) => o.intervalKey)).not.toContain('after_1d');
    expect(overdue.map((o) => o.intervalKey)).not.toContain('after_18d');
    // Default exam reminder is 24h before starts_at.
    const examStart = new Date('2026-05-11T09:00:00Z');
    const examOcc = calculateReminderOccurrences({
      instituteId: INST,
      category: 'exam_schedule',
      resourceType: 'academic_exam',
      resourceId: RES,
      deadline: examStart,
      deadlineRevision: 'rev1',
      remindersPolicy: DEFAULT_REMINDER_POLICIES,
      now: new Date('2026-05-10T09:00:00Z'),
    });
    expect(examOcc.map((o) => o.intervalKey)).toEqual(['before_24h']);
    expect(examOcc[0]!.scheduledFor.toISOString()).toBe('2026-05-10T09:00:00.000Z');
    // COM-BE-31: enquiry follow-up and assignment deadline reminders enabled by default.
    expect(DEFAULT_REMINDER_POLICIES.enquiry_follow_up).toEqual({
      enabled: true, recipients: ['member'], channels: ['in_app'], at_due: true,
    });
    expect(DEFAULT_REMINDER_POLICIES.assignment_deadline).toEqual({
      enabled: true, recipients: ['student'], channels: ['in_app'], hours_before: [24],
    });
    const followUpAt = new Date('2026-05-10T11:30:00Z');
    const followUpOcc = calculateReminderOccurrences({
      instituteId: INST,
      category: 'enquiry_follow_up',
      resourceType: 'student_enquiry_followup',
      resourceId: RES,
      deadline: followUpAt,
      deadlineRevision: '42',
      remindersPolicy: DEFAULT_REMINDER_POLICIES,
      now: followUpAt,
    });
    expect(followUpOcc.map((o) => o.intervalKey)).toEqual(['at_due']);
    expect(followUpOcc[0]!.scheduledFor.toISOString()).toBe('2026-05-10T11:30:00.000Z');
    const assignmentDue = new Date('2026-05-12T10:00:00Z');
    const assignmentOcc = calculateReminderOccurrences({
      instituteId: INST,
      category: 'assignment_deadline',
      resourceType: 'academic_assignment',
      resourceId: RES,
      deadline: assignmentDue,
      deadlineRevision: '43',
      remindersPolicy: DEFAULT_REMINDER_POLICIES,
      now: new Date('2026-05-11T10:00:00Z'),
    });
    expect(assignmentOcc.map((o) => o.intervalKey)).toEqual(['before_24h']);
    expect(assignmentOcc[0]!.scheduledFor.toISOString()).toBe('2026-05-11T10:00:00.000Z');
    // Respect DST boundary for local calendar days under default overdue schedule.
    const nyDeadline = zonedCalendarDate({ year: 2026, month: 3, day: 7 }, 'America/New_York');
    const nyOverdue = calculateReminderOccurrences({
      instituteId: INST,
      category: 'fee_overdue',
      resourceType: 'fee_installment',
      resourceId: RES,
      deadline: nyDeadline,
      deadlineRevision: 'dst',
      remindersPolicy: DEFAULT_REMINDER_POLICIES,
      now: new Date('2026-03-10T15:00:00Z'),
      timezone: 'America/New_York',
      maxWindowMs: 120 * 24 * 3_600_000,
    });
    expect(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(nyOverdue[0]!.scheduledFor)).toBe('2026-03-10');
  });
});
