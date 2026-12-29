import { describe, expect, it } from 'vitest';
import { deliveryRecipientKey, generateDeliveriesForRequest } from '../src/modules/communication/deliveries/delivery-generation.service.js';
import { resolveManualExternalConsentStatus } from '../src/modules/communication/requests/targeting.js';
import { canPrepareManagedResendEmailProvider } from '../src/modules/communication/providers/resolver.service.js';
import { canPrepareManagedResendEmailSender } from '../src/modules/communication/senders/resolver.service.js';

describe('COM-BE-41 managed Resend email preparation', () => {
  it('accepts only active, remotely verified, configured managed Resend email providers', () => {
    const valid = {
      channel: 'email' as const, provider: 'resend' as const, ownershipModel: 'managed' as const,
      isSimulated: false, verificationMode: 'remote', status: 'active', credentialsConfigured: true,
    };
    expect(canPrepareManagedResendEmailProvider(valid)).toBe(true);
    expect(canPrepareManagedResendEmailProvider({ ...valid, status: 'verified' })).toBe(false);
    expect(canPrepareManagedResendEmailProvider({ ...valid, verificationMode: 'simulated' })).toBe(false);
    expect(canPrepareManagedResendEmailProvider({ ...valid, ownershipModel: 'institute' })).toBe(false);
    expect(canPrepareManagedResendEmailProvider({ ...valid, isSimulated: true })).toBe(false);
    expect(canPrepareManagedResendEmailProvider({ ...valid, credentialsConfigured: false })).toBe(false);
  });

  it('requires an active remotely verified managed sender assigned to the prepared provider', () => {
    const valid = {
      providerPreparationAvailable: true, channel: 'email' as const, ownershipModel: 'managed',
      isSimulated: false, verificationMode: 'remote', verificationStatus: 'verified', activationStatus: 'active',
    };
    expect(canPrepareManagedResendEmailSender(valid)).toBe(true);
    expect(canPrepareManagedResendEmailSender({ ...valid, providerPreparationAvailable: false })).toBe(false);
    expect(canPrepareManagedResendEmailSender({ ...valid, verificationStatus: 'pending' })).toBe(false);
    expect(canPrepareManagedResendEmailSender({ ...valid, activationStatus: 'disabled' })).toBe(false);
    expect(canPrepareManagedResendEmailSender({ ...valid, ownershipModel: 'institute' })).toBe(false);
  });

  it('allows manual email preparation only with current consent and leaves other external channels fail-closed', () => {
    expect(resolveManualExternalConsentStatus({ channel: 'email', action: 'consent', guardianMatchesCurrentContact: true }))
      .toEqual({ status: 'eligible', reason: 'PREPARATION_ELIGIBLE' });
    expect(resolveManualExternalConsentStatus({ channel: 'email', action: 'consent', guardianMatchesCurrentContact: false }).reason)
      .toBe('CONSENT_MISSING');
    expect(resolveManualExternalConsentStatus({ channel: 'email', action: 'opt_out', guardianMatchesCurrentContact: true }).reason)
      .toBe('OPTED_OUT');
    expect(resolveManualExternalConsentStatus({ channel: 'email', action: 'revoke', guardianMatchesCurrentContact: true }).reason)
      .toBe('CONSENT_REVOKED');
    expect(resolveManualExternalConsentStatus({ channel: 'email', guardianMatchesCurrentContact: false }).status).toBe('suppressed');
    expect(resolveManualExternalConsentStatus({ channel: 'sms', action: 'consent', guardianMatchesCurrentContact: true }))
      .toEqual({ status: 'suppressed', reason: 'EXTERNAL_POLICY_PENDING' });
  });

  it('uses a stable tenant request recipient key for rendered delivery snapshots', () => {
    const recipient = { recipient_type: 'guardian', student_id: 'student-1', member_id: null, guardian_slot: 2, enquiry_id: null };
    expect(deliveryRecipientKey(recipient)).toBe('guardian:student-1::2:');
    expect(deliveryRecipientKey(recipient)).toBe(deliveryRecipientKey({ ...recipient }));
  });

  it('rejects non-simulated delivery preparation outside managed Resend email before any provider call', async () => {
    await expect(generateDeliveriesForRequest({
      instituteId: 'institute-1', requestId: 'request-1', channel: 'sms', providerConfigId: 'provider-1',
      provider: 'msg91', providerOwnershipModel: 'managed', isSimulated: false,
    })).rejects.toThrow('Only StudentConnect-managed Resend email can be prepared');
  });
});
