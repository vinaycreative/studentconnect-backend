import { describe, expect, it } from 'vitest';
import { defaultPolicy, eventCategory, configurableEvents, mergePolicy, settingsPatch } from '../src/modules/communication/settings/policy.js';
import { policyRestriction, quietUntil } from '../src/modules/communication/settings/eligibility.service.js';
import { readPreferences } from '../src/modules/communication/settings/settings.service.js';
import { staffDecision } from '../src/modules/communication/settings/consent.service.js';

const base = defaultPolicy({});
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
    const saved = mergePolicy(base, changes, false);
    expect(saved.channels).toEqual({ sms: true, in_app: true, email: false, whatsapp: false });
    expect(mergePolicy(saved, { expected_version: 1, quiet_hours: { enabled: false } }, false).events).toEqual(saved.events);
    expect(() => mergePolicy(saved, { expected_version: 1, quiet_hours: { start: '08:00' } }, false)).toThrow();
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
  it('checks channel, category, event, targeting and legacy opt-outs separately', () => {
    const enabled = mergePolicy(base, settingsPatch.parse({ expected_version: 0, events: { 'fees.payment_confirmed': rule } }), false);
    const prefs = readPreferences({});
    expect(policyRestriction(input, base, prefs)).toBe('POLICY_DISABLED');
    expect(policyRestriction(input, enabled, prefs)).toBeNull();
    expect(policyRestriction({ ...input, channel: 'sms' }, enabled, prefs)).toBe('CHANNEL_DISABLED');
    expect(policyRestriction({ ...input, recipient_type: 'member' }, enabled, prefs)).toBe('TARGET_DISABLED');
    expect(policyRestriction(input, enabled, readPreferences({ in_app_enabled: false }))).toBe('PREFERENCE_DISABLED');
    enabled.categories.fees = false;
    expect(policyRestriction(input, enabled, prefs)).toBe('CATEGORY_DISABLED');
    expect(staffDecision.safeParse({ channel: 'email', category: 'fees', contact_ref: 'a'.repeat(64), action: 'consent' }).success).toBe(false);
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
