import { describe, expect, it } from 'vitest';
import { evaluateExecutionBillingGuard, selectDeliveryAdapter } from '../src/modules/communication/deliveries/adapter.js';
import { parseDeliveryWorkerConfig } from '../src/modules/communication/deliveries/config.js';
import { classifyDeliveryOutcome, computeRetryDelayMs } from '../src/modules/communication/deliveries/retry-policy.js';
import { SimulatedProviderAdapter } from '../src/modules/communication/deliveries/simulated-adapter.js';

describe('COM-BE-11 delivery processing unit tests', () => {
  it('blocks real external execution via billing guard and permits simulated in non-production', () => {
    expect(evaluateExecutionBillingGuard({ isSimulated: true, ownershipModel: 'managed' })).toEqual({
      allowed: true, mode: 'simulated',
    });
    expect(evaluateExecutionBillingGuard({ isSimulated: false, ownershipModel: 'managed' })).toEqual({
      allowed: false, code: 'BILLING_ENFORCEMENT_NOT_READY',
    });
    expect(evaluateExecutionBillingGuard({ isSimulated: false, ownershipModel: 'managed', usageReservationId: 'reserved-test-row', reservationValid: true })).toEqual({
      allowed: false, code: 'REAL_DELIVERY_DISABLED',
    });
    expect(evaluateExecutionBillingGuard({ isSimulated: false, ownershipModel: 'institute' })).toEqual({
      allowed: false, code: 'REAL_DELIVERY_DISABLED',
    });
  });

  it('selects adapters only for supported provider ownership and matching simulation scope', () => {
    expect(selectDeliveryAdapter({ channel: 'email', provider: 'resend', ownershipModel: 'managed', isSimulated: true }))
      .toEqual({ allowed: true, adapter: 'simulated' });
    expect(selectDeliveryAdapter({ channel: 'email', provider: 'resend', ownershipModel: 'managed', isSimulated: false }))
      .toEqual({ allowed: true, adapter: 'managed_resend' });
    expect(selectDeliveryAdapter({ channel: 'email', provider: 'resend', ownershipModel: 'institute', isSimulated: false }))
      .toEqual({ allowed: false, code: 'PROVIDER_OWNERSHIP_MISMATCH' });
    expect(selectDeliveryAdapter({ channel: 'sms', provider: 'resend', ownershipModel: 'managed', isSimulated: false }))
      .toEqual({ allowed: false, code: 'UNSUPPORTED_DELIVERY_PROVIDER' });
    expect(selectDeliveryAdapter({ channel: 'email', provider: 'resend', ownershipModel: 'managed', isSimulated: false, providerIsSimulated: true }))
      .toEqual({ allowed: false, code: 'SIMULATION_SCOPE_MISMATCH' });
  });

  it('classifies provider acceptance vs delivery, retries, exhaustion, permanent failures and uncertainty', () => {
    const now = new Date('2026-12-26T10:00:00Z');
    const accepted = classifyDeliveryOutcome({
      outcome: { kind: 'accepted', providerMessageId: 'sim_1', safeMeta: {} },
      attemptNumber: 1, maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 30_000, now,
    });
    expect(accepted.deliveryStatus).toBe('provider_accepted');

    const delivered = classifyDeliveryOutcome({
      outcome: { kind: 'delivered', providerMessageId: 'sim_2', safeMeta: {} },
      attemptNumber: 1, maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 30_000, now,
    });
    expect(delivered.deliveryStatus).toBe('delivered');

    const retry = classifyDeliveryOutcome({
      outcome: { kind: 'retryable_failed', errorCode: 'TEMP', errorMessage: 'busy' },
      attemptNumber: 1, maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 30_000, now, random: () => 0.5,
    });
    expect(retry.deliveryStatus).toBe('retry_scheduled');
    expect(retry.retryable).toBe(true);
    expect(retry.nextRetryAt?.getTime()).toBeGreaterThan(now.getTime());

    const exhausted = classifyDeliveryOutcome({
      outcome: { kind: 'retryable_failed', errorCode: 'TEMP', errorMessage: 'busy' },
      attemptNumber: 3, maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 30_000, now,
    });
    expect(exhausted.deliveryStatus).toBe('failed');
    expect(exhausted.errorCode).toBe('RETRY_EXHAUSTED');

    const uncertain = classifyDeliveryOutcome({
      outcome: { kind: 'uncertain', errorCode: 'TIMEOUT', errorMessage: 'unknown' },
      attemptNumber: 1, maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 30_000, now,
    });
    expect(uncertain.deliveryStatus).toBe('uncertain');
    expect(uncertain.retryable).toBe(false);
    expect(uncertain.uncertain).toBe(true);

    expect(computeRetryDelayMs({ attemptNumber: 1, baseDelayMs: 1000, maxDelayMs: 10_000, retryAfterSeconds: 5 })).toBe(5000);
    expect(computeRetryDelayMs({ attemptNumber: 1, baseDelayMs: 1000, maxDelayMs: 3_000, retryAfterSeconds: 10 })).toBe(3000);
  });

  it('defaults delivery worker to disabled and simulated-only', async () => {
    const cfg = parseDeliveryWorkerConfig({});
    expect(cfg.enabled).toBe(false);
    expect(cfg.onlySimulated).toBe(true);
    expect(cfg.realDispatchEnabled).toBe(false);
    expect(parseDeliveryWorkerConfig({ realDispatchEnabled: true }).onlySimulated).toBe(false);

    const adapter = new SimulatedProviderAdapter();
    const res = await adapter.send({
      deliveryId: 'd1', instituteId: 'i1', channel: 'email', provider: 'ses', providerConfigId: 'p1',
      ownershipModel: 'institute', isSimulated: false, destination: 'a@b.com', subject: 'Hi', content: {},
      senderIdentityId: null, templateId: null, templateApprovalId: null, correlationId: 'c1',
      idempotencyKey: 'k1', timeoutMs: 1000,
    });
    expect(res.kind).toBe('config_failed');
  });

  it('uses defaults for blank optional numbers and rejects invalid configured numbers', () => {
    expect(parseDeliveryWorkerConfig({ batchSize: '', pollIntervalMs: '' })).toMatchObject({ batchSize: 20, pollIntervalMs: 2000 });
    expect(() => parseDeliveryWorkerConfig({ batchSize: 'not-a-number' })).toThrow();
  });
});
