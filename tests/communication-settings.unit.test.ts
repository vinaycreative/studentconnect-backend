import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EVENT_POLICIES,
  DEFAULT_EVENT_RECIPIENT_INTENT,
  DEFAULT_REMINDER_POLICIES,
  category,
  channel,
  configurableEvents,
  defaultPolicy,
  defaultStoredPolicy,
  eventCategory,
  mergePolicy,
  permits,
  policySchema,
  resolveEffectivePolicy,
  settingsPatch,
  storedPolicySchema,
} from '../src/modules/communication/settings/policy.js';
import { policyRestriction, quietUntil } from '../src/modules/communication/settings/eligibility.service.js';
import { readPreferences } from '../src/modules/communication/settings/settings.service.js';
import { staffDecision } from '../src/modules/communication/settings/consent.service.js';

const base = defaultPolicy({});
const storedBase = defaultStoredPolicy({});
const rule = { enabled: true, recipients: ['student'], channels: ['in_app'] };
const input = { institute_id: 'a', recipient_id: 'b', recipient_type: 'student', channel: 'in_app',
  purpose: { event: 'fees.payment_confirmed' } } as const;

describe('COM-BE-04 policy validation', () => {
  it('allows only the configurable outbox catalogue and preserves unrelated policy fields', () => {
    expect(configurableEvents.every(e => !/^(auth|platform)\./.test(e) && eventCategory(e))).toBe(true);
    const changes = settingsPatch.parse({ expected_version: 0, channels: { sms: true },
      events: { 'fees.payment_confirmed': rule }, reminders: {
        fee_upcoming: { ...rule, days_before: [0, 90] }, fee_overdue: { ...rule, days_after: [2] },
        exam_schedule: { ...rule, hours_before: 168 }, assignment_deadline: { ...rule, hours_before: [1] },
        enquiry_follow_up: { ...rule, at_due: true, recipients: ['member'] },
      } });
    const saved = mergePolicy(storedBase, changes, false);
    expect(saved.channels).toEqual({ sms: true, in_app: true, email: false, whatsapp: false });
    expect(mergePolicy(saved, { expected_version: 1, quiet_hours: { enabled: false } }, false).events).toEqual(saved.events);
    expect(() => mergePolicy(saved, { expected_version: 1, quiet_hours: { start: '08:00' } }, false)).toThrow();
    // Unchanged default events are not persisted into stored overrides.
    expect(Object.keys(saved.events)).toEqual(['fees.payment_confirmed']);
    expect(resolveEffectivePolicy(saved).events['enquiry.created']).toEqual({ enabled: true, recipients: ['member'], channels: ['in_app'] });
  });
  it.each([
    { channels: { push: true } }, { channels: { email: 'yes' } }, { quiet_hours: { start: '24:00' } },
    { events: { 'auth.activation_requested': rule } }, { events: { 'platform.subscription.expired': rule } },
    { events: { custom: rule } }, { events: { 'website.publication_changed': rule } },
    { events: { 'fees.refund_processed': { ...rule, recipients: ['guardian'] } } },
    { events: { 'fees.refund_processed': { ...rule, channels: ['sms', 'sms'] } } },
    { reminders: { fee_upcoming: { ...rule, days_before: [1, 1] } } },
    { reminders: { fee_overdue: { ...rule, days_after: [0] } } },
    { reminders: { exam_schedule: { ...rule, hours_before: 169 } } },
    { reminders: { custom: rule } }, { guardians: { targeting: 'everyone' } },
  ])('rejects invalid policy %j', invalid => {
    expect(settingsPatch.safeParse({ expected_version: 0, ...invalid }).success).toBe(false);
  });
  it('enables supported in-app defaults and respects explicit disables across policy layers', () => {
    const prefs = readPreferences({});
    // Supported in-app event works with missing stored overrides.
    expect(policyRestriction(input, storedBase, prefs)).toBeNull();
    expect(policyRestriction(input, base, prefs)).toBeNull();
    // External channels stay disabled by default.
    expect(base.channels).toEqual({ in_app: true, email: false, sms: false, whatsapp: false });
    expect(Object.values(DEFAULT_EVENT_POLICIES).every(p => p?.enabled === true && p.channels.length === 1 && p.channels[0] === 'in_app')).toBe(true);
    // Unsupported/incomplete events remain disabled by default.
    expect(policyRestriction({ ...input, purpose: { event: 'student.enrollment_created' } }, base, prefs)).toBe('POLICY_DISABLED');
    expect(policyRestriction({ ...input, purpose: { event: 'enquiry.follow_up_due' } }, base, prefs)).toBe('POLICY_DISABLED');
    // COM-BE-30 / COM-BE-31: fee, exam, enquiry follow-up, and assignment reminders are enabled by default.
    expect(policyRestriction({ ...input, purpose: { reminder: 'fee_upcoming' } }, base, prefs)).toBeNull();
    expect(policyRestriction({ ...input, purpose: { reminder: 'fee_overdue' } }, base, prefs)).toBeNull();
    expect(policyRestriction({ ...input, purpose: { reminder: 'exam_schedule' } }, base, prefs)).toBeNull();
    expect(policyRestriction({ ...input, purpose: { reminder: 'assignment_deadline' } }, base, prefs)).toBeNull();
    expect(policyRestriction({ ...input, recipient_type: 'member', purpose: { reminder: 'enquiry_follow_up' } }, base, prefs)).toBeNull();
    const disabledFollowup = resolveEffectivePolicy(mergePolicy(storedBase, settingsPatch.parse({
      expected_version: 0,
      reminders: { enquiry_follow_up: { ...rule, enabled: false, recipients: ['member'], at_due: true } },
    }), true));
    expect(policyRestriction({ ...input, recipient_type: 'member', purpose: { reminder: 'enquiry_follow_up' } }, disabledFollowup, prefs)).toBe('POLICY_DISABLED');
    expect(policyRestriction({ ...input, purpose: { reminder: 'assignment_deadline' } }, disabledFollowup, prefs)).toBeNull();
    const disabledFeeReminder = resolveEffectivePolicy(mergePolicy(storedBase, settingsPatch.parse({
      expected_version: 0,
      reminders: { fee_upcoming: { ...rule, enabled: false, days_before: [3, 0] } },
    }), true));
    expect(policyRestriction({ ...input, purpose: { reminder: 'fee_upcoming' } }, disabledFeeReminder, prefs)).toBe('POLICY_DISABLED');
    expect(policyRestriction({ ...input, purpose: { reminder: 'fee_overdue' } }, disabledFeeReminder, prefs)).toBeNull();
    // Explicit overrides are respected and win over defaults.
    const disabledEvent = resolveEffectivePolicy(mergePolicy(storedBase, settingsPatch.parse({
      expected_version: 0,
      events: { 'fees.payment_confirmed': { ...rule, enabled: false } },
    }), false));
    expect(policyRestriction(input, disabledEvent, prefs)).toBe('POLICY_DISABLED');
    const reEnabled = resolveEffectivePolicy(mergePolicy(disabledEvent, settingsPatch.parse({
      expected_version: 1,
      events: { 'fees.payment_confirmed': rule },
    }), false));
    expect(policyRestriction(input, reEnabled, prefs)).toBeNull();
    expect(policyRestriction({ ...input, channel: 'sms' }, reEnabled, prefs)).toBe('CHANNEL_DISABLED');
    expect(policyRestriction({ ...input, recipient_type: 'member' }, reEnabled, prefs)).toBe('TARGET_DISABLED');
    expect(policyRestriction(input, reEnabled, readPreferences({ in_app_enabled: false }))).toBe('PREFERENCE_DISABLED');
    expect(policyRestriction(input, reEnabled, readPreferences({ in_app_enabled: false, communication_v1: { version: 1, updated_at: null, channels: { in_app: true }, categories: {} } }))).toBeNull();
    expect(policyRestriction(input, reEnabled, readPreferences({ communication_v1: { version: 1, updated_at: null, channels: {}, categories: { fees: false } } }))).toBe('PREFERENCE_DISABLED');
    expect(policyRestriction(input, reEnabled, readPreferences(null))).toBeNull();
    const disabledCategory = { ...reEnabled, categories: { ...reEnabled.categories, fees: false } };
    expect(policyRestriction(input, disabledCategory, prefs)).toBe('CATEGORY_DISABLED');
    const disabledChannel = { ...reEnabled, channels: { ...reEnabled.channels, in_app: false } };
    expect(policyRestriction(input, disabledChannel, prefs)).toBe('CHANNEL_DISABLED');
    expect(staffDecision.safeParse({ channel: 'email', category: 'fees', contact_ref: 'a'.repeat(64), action: 'consent' }).success).toBe(false);
  });
});

describe('COM-BE-27 default policy registry', () => {
  it('enables all implemented COM-BE-19..22 and COM-BE-28 in-app events without enabling external channels or reminders', () => {
    const expected = [
      'enquiry.created', 'enquiry.assigned', 'student.admission_confirmed', 'student.batch_assignment_changed',
      'fees.agreement_available', 'fees.installment_due_date_changed',
      'fees.payment_confirmed', 'fees.receipt_available', 'fees.adjustment_applied', 'fees.refund_processed',
      'attendance.absence_finalized', 'attendance.corrected',
      'academic.lecture_rescheduled', 'academic.lecture_cancelled', 'academic.holiday_changed',
      'academic.material_published', 'academic.assignment_published', 'academic.assignment_deadline_changed', 'academic.assignment_evaluated',
      'exam.scheduled', 'exam.schedule_changed', 'exam.cancelled', 'exam.results_published', 'exam.results_corrected',
      'ranking.published', 'reward.status_changed',
      'website.publication_changed', 'communication.purchase_confirmed',
      'subscription.trial_started', 'subscription.expiring', 'subscription.expired', 'subscription.renewed',
      'communication.credits_low', 'communication.credits_depleted', 'communication.manual_credit_adjusted',
      'communication.provider_config_status_changed', 'communication.delivery_terminal_failure',
    ] as const;
    expect(Object.keys(DEFAULT_EVENT_POLICIES).sort()).toEqual([...expected].sort());
    expect(base.reminders).toEqual(DEFAULT_REMINDER_POLICIES);
    expect(base.guardians).toEqual({ enabled: false, targeting: 'primary' });
    for (const key of expected) {
      expect(base.events[key]?.enabled).toBe(true);
      expect(base.events[key]?.channels).toEqual(['in_app']);
    }
    // COM-BE-29: faculty in-app defaults for lectures & holidays; guardian allowed on academic & exam only with external channel.
    expect(base.events['academic.lecture_rescheduled']?.recipients).toEqual(['student', 'member']);
    expect(base.events['academic.lecture_cancelled']?.recipients).toEqual(['student', 'member']);
    expect(base.events['academic.holiday_changed']?.recipients).toEqual(['student', 'member']);
    expect(base.reminders.subscription_expiry?.days_before).toEqual([7, 1]);
    expect(base.category_channels.subscription).toEqual({ in_app: true, email: false, sms: false, whatsapp: false });
    expect(settingsPatch.safeParse({ expected_version: 0, low_credit_threshold_micro_paise: null }).success).toBe(true);
    expect(settingsPatch.safeParse({ expected_version: 0, low_credit_threshold_micro_paise: 0 }).success).toBe(false);
    expect(settingsPatch.safeParse({ expected_version: 0, low_credit_threshold_micro_paise: 500000000 }).success).toBe(true);
    expect(permits('academic', 'guardian')).toBe(true);
    expect(permits('exam', 'guardian')).toBe(true);
    expect(permits('announcement', 'guardian')).toBe(false);
    expect(settingsPatch.safeParse({ expected_version: 0, events: { 'academic.holiday_changed': { enabled: true, recipients: ['guardian'], channels: ['sms'] } } }).success).toBe(true);
    expect(settingsPatch.safeParse({ expected_version: 0, events: { 'exam.results_published': { enabled: true, recipients: ['guardian'], channels: ['whatsapp'] } } }).success).toBe(true);
    expect(settingsPatch.safeParse({ expected_version: 0, events: { 'academic.holiday_changed': { enabled: true, recipients: ['guardian'], channels: ['in_app'] } } }).success).toBe(false);
    expect(DEFAULT_EVENT_RECIPIENT_INTENT['student.admission_confirmed']).toEqual({ student: true, guardian: true, faculty: false });
    expect(DEFAULT_EVENT_RECIPIENT_INTENT['fees.installment_reminder_due']).toEqual({ student: true, guardian: true, faculty: false });
    expect(DEFAULT_EVENT_RECIPIENT_INTENT['fees.payment_confirmed']).toEqual({ student: true, guardian: true, faculty: false });
    expect(DEFAULT_EVENT_RECIPIENT_INTENT['attendance.absence_finalized']).toEqual({ student: true, guardian: true, faculty: false });
    expect(DEFAULT_EVENT_RECIPIENT_INTENT['academic.holiday_changed']).toEqual({ student: true, guardian: true, faculty: true });
    expect(DEFAULT_EVENT_RECIPIENT_INTENT['academic.lecture_rescheduled']).toEqual({ student: true, guardian: false, faculty: true });
    expect(DEFAULT_EVENT_RECIPIENT_INTENT['academic.lecture_cancelled']).toEqual({ student: true, guardian: false, faculty: true });
    expect(DEFAULT_EVENT_RECIPIENT_INTENT['academic.assignment_published']).toEqual({ student: true, guardian: false, faculty: false });
    expect(DEFAULT_EVENT_RECIPIENT_INTENT['exam.scheduled']).toEqual({ student: true, guardian: true, faculty: false });
    expect(DEFAULT_EVENT_RECIPIENT_INTENT['exam.approaching']).toEqual({ student: true, guardian: true, faculty: false });
    expect(DEFAULT_EVENT_RECIPIENT_INTENT['exam.results_published']).toEqual({ student: true, guardian: true, faculty: false });
  });
});

describe('COM-BE-04 quiet hours', () => {
  it.each([
    ['Asia/Kolkata', '2026-01-01T15:29:59Z', null],
    ['Asia/Kolkata', '2026-01-01T15:30:00Z', '2026-01-02T02:30:00.000Z'],
    ['Asia/Kolkata', '2026-01-02T02:30:00Z', null],
    ['UTC', '2026-01-01T15:30:00Z', null],
    ['America/New_York', '2026-03-08T03:00:00Z', '2026-03-08T12:00:00.000Z'],
    ['America/New_York', '2026-11-01T02:00:00Z', '2026-11-01T13:00:00.000Z'],
  ] as const)('uses %s wall time at %s', (zone, now, next) => {
    expect(quietUntil(new Date(now), zone, base.quiet_hours)).toBe(next);
  });
  it('uses the first real minute after a skipped end and handles disabled windows', () => {
    const now = new Date('2026-03-08T06:55:00Z');
    const quiet = { enabled: true, start: '01:00', end: '02:30' };
    expect(quietUntil(now, 'America/New_York', quiet)).toBe('2026-03-08T07:00:00.000Z');
    expect(quietUntil(now, 'America/New_York', { ...quiet, enabled: false })).toBeNull();
  });
});

describe('COM-BE-34 category-level channel preferences & precedence', () => {
  it('defaults all 9 categories to in_app=true and external=false and inherits global flags when unset', () => {
    const categories = ['announcement', 'enquiry', 'student', 'fees', 'attendance', 'academic', 'exam', 'website', 'communication'] as const;
    for (const cat of categories) {
      expect(base.category_channels[cat]).toEqual({ in_app: true, email: false, sms: false, whatsapp: false });
    }
    // Legacy institute enabling global SMS without explicit category_channels preserves compatibility.
    const legacyGlobalSms = resolveEffectivePolicy(mergePolicy(storedBase, settingsPatch.parse({
      expected_version: 0,
      channels: { sms: true },
    }), false));
    expect(legacyGlobalSms.category_channels.fees.sms).toBe(true);
    expect(legacyGlobalSms.category_channels.fees.email).toBe(false);
    expect(Object.keys(mergePolicy(storedBase, settingsPatch.parse({ expected_version: 0, channels: { sms: true } }), false).category_channels)).toEqual([]);
  });

  it('enforces strict top-down precedence and supports null reset of category channel and event overrides', () => {
    const prefs = readPreferences({});
    // 1. Category external=true while global email=false never enables effective email.
    const savedCatEmail = mergePolicy(storedBase, settingsPatch.parse({
      expected_version: 0,
      category_channels: { fees: { email: true } },
    }), false);
    expect(savedCatEmail.channels.email).toBe(false);
    expect(savedCatEmail.category_channels.fees?.email).toBe(true);
    const effCatEmail = resolveEffectivePolicy(savedCatEmail);
    expect(effCatEmail.category_channels.fees.email).toBe(false);
    expect(policyRestriction({
      institute_id: 'a', recipient_id: 'b', recipient_type: 'student',
      channel: 'email', purpose: { category: 'fees' },
    }, effCatEmail, prefs)).toBe('CHANNEL_DISABLED');

    // 2. Global sms=true + category_channels.fees.sms=false beats explicit event override enabling sms.
    const blockedEvent = mergePolicy(savedCatEmail, settingsPatch.parse({
      expected_version: 1,
      channels: { sms: true },
      category_channels: { fees: { sms: false } },
      events: { 'fees.payment_confirmed': { enabled: true, recipients: ['student'], channels: ['in_app', 'sms'] } },
    }), false);
    const effBlocked = resolveEffectivePolicy(blockedEvent);
    expect(effBlocked.category_channels.fees.sms).toBe(false);
    expect(effBlocked.category_channels.exam.sms).toBe(true);
    expect(policyRestriction({
      institute_id: 'a', recipient_id: 'b', recipient_type: 'student',
      channel: 'sms', purpose: { event: 'fees.payment_confirmed' },
    }, effBlocked, prefs)).toBe('CATEGORY_CHANNEL_DISABLED');
    expect(policyRestriction({
      institute_id: 'a', recipient_id: 'b', recipient_type: 'student',
      channel: 'sms', purpose: { event: 'exam.scheduled' },
    }, effBlocked, prefs)).toBe('TARGET_DISABLED');

    // 3. Disabled category beats explicit event override and category_channels.
    const catDisabled = mergePolicy(blockedEvent, settingsPatch.parse({
      expected_version: 2,
      categories: { fees: false },
    }), false);
    const effCatDisabled = resolveEffectivePolicy(catDisabled);
    expect(effCatDisabled.category_channels.fees.in_app).toBe(false);
    expect(policyRestriction({
      institute_id: 'a', recipient_id: 'b', recipient_type: 'student',
      channel: 'in_app', purpose: { event: 'fees.payment_confirmed' },
    }, effCatDisabled, prefs)).toBe('CATEGORY_DISABLED');
    // Unrelated event and category overrides remain untouched.
    expect(catDisabled.events['fees.payment_confirmed']).toEqual({ enabled: true, recipients: ['student'], channels: ['in_app', 'sms'] });
    expect(catDisabled.category_channels.fees?.email).toBe(true);

    // 4. Null resets remove stored overrides and restore inherited defaults.
    const reset = mergePolicy(catDisabled, settingsPatch.parse({
      expected_version: 3,
      categories: { fees: true },
      category_channels: { fees: { sms: null, email: null } },
      events: { 'fees.payment_confirmed': null },
    }), false);
    expect(reset.category_channels.fees).toBeUndefined();
    expect(reset.events['fees.payment_confirmed']).toBeUndefined();
    expect(resolveEffectivePolicy(reset).category_channels.fees.sms).toBe(true);
    expect(resolveEffectivePolicy(reset).events['fees.payment_confirmed']).toEqual(DEFAULT_EVENT_POLICIES['fees.payment_confirmed']);
  });

  it('rejects invalid category_channels payloads', () => {
    expect(settingsPatch.safeParse({ expected_version: 0, category_channels: { unknown: { in_app: false } } }).success).toBe(false);
    expect(settingsPatch.safeParse({ expected_version: 0, category_channels: { fees: { push: true } } }).success).toBe(false);
    expect(settingsPatch.safeParse({ expected_version: 0, category_channels: { fees: {} } }).success).toBe(false);
    expect(settingsPatch.safeParse({ expected_version: 0, category_channels: { fees: { email: 'yes' } } }).success).toBe(false);
  });
});

describe('COM-BE-39 backward-compatible stored policy resolution', () => {
  const legacyBase = {
    channels: { in_app: true, email: false, sms: false, whatsapp: false },
    categories: {
      announcement: true,
      enquiry: true,
      student: true,
      fees: false,
      attendance: true,
      academic: true,
      exam: true,
      website: true,
      communication: true,
    },
    category_channels: {},
    events: {},
    reminders: {},
    guardians: { enabled: false, targeting: 'primary' as const },
    quiet_hours: { enabled: true, start: '21:00', end: '08:00' },
  };

  it('parses legacy policies missing subscription and fills defaults in effective policy', () => {
    const parsed = storedPolicySchema.safeParse(legacyBase);
    expect(parsed.success).toBe(true);
    const effective = resolveEffectivePolicy(parsed.data!);
    expect(policySchema.safeParse(effective).success).toBe(true);
    expect(Object.keys(effective.categories).sort()).toEqual([...category.options].sort());
    expect(effective.categories.subscription).toBe(true);
    expect(effective.categories.fees).toBe(false);
    expect(effective.channels).toEqual({ in_app: true, email: false, sms: false, whatsapp: false });
    expect(effective.category_channels.subscription).toEqual({ in_app: true, email: false, sms: false, whatsapp: false });
    expect(effective.category_channels.fees).toEqual({ in_app: false, email: false, sms: false, whatsapp: false });
  });

  it('parses legacy policies missing multiple categories and empty category/channel maps', () => {
    const multiMissing = storedPolicySchema.parse({
      ...legacyBase,
      channels: { in_app: true },
      categories: { enquiry: false },
    });
    const effective = resolveEffectivePolicy(multiMissing);
    expect(Object.keys(effective.channels).sort()).toEqual([...channel.options].sort());
    expect(Object.keys(effective.categories).sort()).toEqual([...category.options].sort());
    expect(effective.categories.enquiry).toBe(false);
    expect(effective.categories.subscription).toBe(true);
    expect(effective.categories.fees).toBe(true);
    expect(effective.channels).toEqual({ in_app: true, email: false, sms: false, whatsapp: false });

    const emptyMaps = storedPolicySchema.parse({ ...legacyBase, channels: {}, categories: {} });
    const emptyEffective = resolveEffectivePolicy(emptyMaps);
    expect(emptyEffective.channels).toEqual({ in_app: true, email: false, sms: false, whatsapp: false });
    expect(category.options.every(c => emptyEffective.categories[c] === true)).toBe(true);
  });

  it('preserves explicit subscription=false, custom reminders, category_channels, and explicit external channels', () => {
    const stored = storedPolicySchema.parse({
      ...legacyBase,
      channels: { in_app: true, email: true, sms: false, whatsapp: false },
      categories: { ...legacyBase.categories, subscription: false },
      category_channels: { fees: { email: false } },
      reminders: { fee_upcoming: { enabled: true, recipients: ['student'], channels: ['in_app'], days_before: [5, 1] } },
    });
    const effective = resolveEffectivePolicy(stored);
    expect(effective.categories.subscription).toBe(false);
    expect(effective.categories.fees).toBe(false);
    expect(effective.channels.email).toBe(true);
    expect(effective.channels.sms).toBe(false);
    expect(effective.category_channels.fees.email).toBe(false);
    expect(effective.reminders.fee_upcoming?.days_before).toEqual([5, 1]);
    expect(policyRestriction({
      institute_id: 'a', recipient_id: 'b', recipient_type: 'member',
      channel: 'in_app', purpose: { event: 'subscription.expiring' },
    }, effective, readPreferences({}))).toBe('CATEGORY_DISABLED');
  });

  it('rejects invalid stored category value types and unknown categories', () => {
    expect(storedPolicySchema.safeParse({ ...legacyBase, categories: { ...legacyBase.categories, fees: 'yes' } }).success).toBe(false);
    expect(storedPolicySchema.safeParse({ ...legacyBase, categories: { ...legacyBase.categories, unknown_cat: true } }).success).toBe(false);
    expect(storedPolicySchema.safeParse({ ...legacyBase, channels: { ...legacyBase.channels, push: true } }).success).toBe(false);
    expect(storedPolicySchema.safeParse({ ...legacyBase, channels: { ...legacyBase.channels, email: 1 } }).success).toBe(false);
  });

  it('preserves legacy missing keys during partial updates without freezing defaults', () => {
    const legacyStored = storedPolicySchema.parse(legacyBase);
    const updated = mergePolicy(legacyStored, settingsPatch.parse({
      expected_version: 2,
      quiet_hours: { enabled: false },
    }), false);
    expect('subscription' in updated.categories).toBe(false);
    expect(updated.categories.fees).toBe(false);
    expect(updated.quiet_hours.enabled).toBe(false);
    expect(resolveEffectivePolicy(updated).categories.subscription).toBe(true);
  });
});
