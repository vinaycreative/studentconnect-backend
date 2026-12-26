import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptCredentialEnvelope,
  encryptCredentialEnvelope,
  loadCredentialKeyRing,
  type CredentialContext,
} from '../src/modules/communication/providers/crypto.js';
import {
  lookupProvider,
  validateProviderConfig,
  validateProviderCredentials,
} from '../src/modules/communication/providers/registry.js';

const keyV1 = randomBytes(32).toString('hex');
const keyV2 = randomBytes(32).toString('hex');

const baseContext: CredentialContext = {
  configId: randomUUID(),
  ownershipModel: 'institute',
  instituteId: randomUUID(),
  channel: 'email',
  provider: 'smtp',
};

describe('COM-BE-06 provider registry & validation', () => {
  it('supports only approved provider/channel combinations', () => {
    expect(lookupProvider('email', 'smtp')).not.toBeNull();
    expect(lookupProvider('email', 'ses')).not.toBeNull();
    expect(lookupProvider('sms', 'msg91')).not.toBeNull();
    expect(lookupProvider('whatsapp', 'meta_cloud')).not.toBeNull();
    expect(lookupProvider('whatsapp', 'msg91')).not.toBeNull();

    expect(lookupProvider('sms', 'smtp')).toBeNull();
    expect(lookupProvider('whatsapp', 'ses')).toBeNull();
    expect(lookupProvider('sms', 'meta_cloud')).toBeNull();
    expect(lookupProvider('email', 'msg91')).toBeNull();
  });

  it('rejects sensitive keys in non-secret config and validates credential schemas', () => {
    const smtp = lookupProvider('email', 'smtp')!;
    expect(validateProviderConfig(smtp, { host: 'smtp.example.com', port: 587, password: 'nope' }).ok).toBe(false);
    expect(validateProviderConfig(smtp, { host: 'smtp.example.com', port: 587 }).ok).toBe(true);
    expect(validateProviderCredentials(smtp, { username: 'user', password: 'synthetic-password' }).ok).toBe(true);
    expect(validateProviderCredentials(smtp, { username: 'user' }).ok).toBe(false);

    const ses = lookupProvider('email', 'ses')!;
    expect(validateProviderConfig(ses, { region: 'ap-south-1' }).ok).toBe(true);
    expect(validateProviderConfig(ses, { region: 'bad-region' }).ok).toBe(false);

    const meta = lookupProvider('whatsapp', 'meta_cloud')!;
    expect(validateProviderConfig(meta, { waba_id: '123456789' }).ok).toBe(true);
    expect(validateProviderCredentials(meta, { access_token: 'synthetic-meta-access-token-12345' }).ok).toBe(true);
  });
});

describe('COM-BE-06 AES-256-GCM credential encryption', () => {
  it('round-trips credentials with unique nonces and rejects tampering or wrong context', () => {
    const ring = loadCredentialKeyRing({ activeVersion: 'v1', activeKey: keyV1 });
    const secret = { username: 'smtp-user', password: 'synthetic-password-123' };

    const first = encryptCredentialEnvelope(baseContext, secret, ring);
    const second = encryptCredentialEnvelope(baseContext, secret, ring);
    expect(first.envelope.iv).not.toBe(second.envelope.iv);
    expect(first.envelope.ciphertext).not.toBe(second.envelope.ciphertext);
    expect(JSON.stringify(first.envelope)).not.toContain('synthetic-password-123');
    expect(decryptCredentialEnvelope(baseContext, first.envelope, ring)).toEqual(secret);

    // Tampered ciphertext rejected
    const tampered = { ...first.envelope, ciphertext: (first.envelope.ciphertext[0] === '0' ? '1' : '0') + first.envelope.ciphertext.slice(1) };
    expect(() => decryptCredentialEnvelope(baseContext, tampered, ring)).toThrow();

    // Tampered auth tag rejected
    const badTag = { ...first.envelope, tag: (first.envelope.tag[0] === '0' ? '1' : '0') + first.envelope.tag.slice(1) };
    expect(() => decryptCredentialEnvelope(baseContext, badTag, ring)).toThrow();

    // Transplant to another institute or config rejected by AAD
    expect(() => decryptCredentialEnvelope({ ...baseContext, instituteId: randomUUID() }, first.envelope, ring)).toThrow();
    expect(() => decryptCredentialEnvelope({ ...baseContext, configId: randomUUID() }, first.envelope, ring)).toThrow();
    expect(() => decryptCredentialEnvelope({ ...baseContext, ownershipModel: 'managed', instituteId: null }, first.envelope, ring)).toThrow();
  });

  it('rejects missing or invalid keys and supports previous key versions for decryption', () => {
    expect(() => loadCredentialKeyRing({ activeVersion: 'v1', activeKey: '' })).toThrow(/not configured/i);
    expect(() => loadCredentialKeyRing({ activeVersion: 'v1', activeKey: 'short-key' })).toThrow(/64 hexadecimal/i);
    expect(() => loadCredentialKeyRing({ activeVersion: 'v1', activeKey: keyV1, previousKeysJson: '{bad' })).toThrow(/valid JSON/i);

    const ringV1 = loadCredentialKeyRing({ activeVersion: 'v1', activeKey: keyV1 });
    const encrypted = encryptCredentialEnvelope(baseContext, { auth_key: 'synthetic-msg91-key' }, ringV1);

    const ringV2 = loadCredentialKeyRing({
      activeVersion: 'v2',
      activeKey: keyV2,
      previousKeysJson: JSON.stringify({ v1: keyV1 }),
    });
    expect(decryptCredentialEnvelope(baseContext, encrypted.envelope, ringV2)).toEqual({ auth_key: 'synthetic-msg91-key' });

    const ringOnlyV2 = loadCredentialKeyRing({ activeVersion: 'v2', activeKey: keyV2 });
    expect(() => decryptCredentialEnvelope(baseContext, encrypted.envelope, ringOnlyV2)).toThrow(/unavailable/i);
  });
});
