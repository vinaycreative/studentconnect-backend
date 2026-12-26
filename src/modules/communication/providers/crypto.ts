import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { env } from '../../../config/env.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { ExternalChannel, OwnershipModel, ProviderId } from './registry.js';

export const ENVELOPE_ALGORITHM = 'aes-256-gcm' as const;
export const ENVELOPE_VERSION = 1 as const;
const KEY_VERSION_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const HEX_KEY_REGEX = /^[0-9a-f]{64}$/i;

export const credentialEnvelopeSchema = z.strictObject({
  alg: z.literal(ENVELOPE_ALGORITHM),
  v: z.literal(ENVELOPE_VERSION),
  key_version: z.string().regex(KEY_VERSION_REGEX),
  iv: z.string().regex(/^[0-9a-f]{24}$/i),
  tag: z.string().regex(/^[0-9a-f]{32}$/i),
  ciphertext: z.string().regex(/^(?:[0-9a-f]{2})+$/i),
});

export type CredentialEnvelope = z.infer<typeof credentialEnvelopeSchema>;

export type CredentialContext = {
  configId: string;
  ownershipModel: OwnershipModel;
  instituteId: string | null;
  channel: ExternalChannel;
  provider: ProviderId;
};

export interface CredentialKeyRing {
  activeVersion: string;
  keys: Map<string, Buffer>;
}

const keyUnavailable = (message = 'Provider credential encryption key is unavailable') =>
  new AppError(503, 'CREDENTIAL_KEY_UNAVAILABLE', message);

const integrityError = () =>
  new AppError(500, 'CREDENTIAL_DECRYPTION_FAILED', 'Unable to decrypt provider credentials');

function parseHexKey(raw: string): Buffer {
  if (!HEX_KEY_REGEX.test(raw)) {
    throw keyUnavailable('Encryption key must be exactly 64 hexadecimal characters (256-bit)');
  }
  return Buffer.from(raw, 'hex');
}

/**
 * Loads the dedicated AES-256-GCM keyring strictly from communication credential env vars.
 * Never falls back to SUPABASE_JWT_SECRET or any hardcoded default key.
 */
export function loadCredentialKeyRing(source: {
  activeVersion?: string;
  activeKey?: string;
  previousKeysJson?: string;
} = {
  activeVersion: env.COMMUNICATION_CREDENTIAL_KEY_VERSION,
  activeKey: env.COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY,
  previousKeysJson: env.COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS,
}): CredentialKeyRing {
  const activeVersion = source.activeVersion?.trim() || 'v1';
  if (!KEY_VERSION_REGEX.test(activeVersion)) {
    throw keyUnavailable('Invalid COMMUNICATION_CREDENTIAL_KEY_VERSION format');
  }
  if (!source.activeKey?.trim()) {
    throw keyUnavailable('COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY is not configured');
  }

  const keys = new Map<string, Buffer>();
  keys.set(activeVersion, parseHexKey(source.activeKey.trim()));

  if (source.previousKeysJson?.trim()) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(source.previousKeysJson);
    } catch {
      throw keyUnavailable('COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS must be valid JSON');
    }
    const mapSchema = z.record(z.string().regex(KEY_VERSION_REGEX), z.string().regex(HEX_KEY_REGEX));
    const parsedMap = mapSchema.safeParse(parsedJson);
    if (!parsedMap.success) {
      throw keyUnavailable('COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS contains invalid key entries');
    }
    for (const [ver, hex] of Object.entries(parsedMap.data)) {
      if (!keys.has(ver)) keys.set(ver, Buffer.from(hex, 'hex'));
    }
  }

  return { activeVersion, keys };
}

function buildAad(context: CredentialContext): Buffer {
  return Buffer.from(JSON.stringify([
    'sc-comm-provider-cred-v1',
    context.configId,
    context.ownershipModel,
    context.instituteId ?? 'global',
    context.channel,
    context.provider,
  ]), 'utf8');
}

export function encryptCredentialEnvelope(
  context: CredentialContext,
  plaintext: Record<string, unknown>,
  keyRing: CredentialKeyRing = loadCredentialKeyRing(),
): { envelope: CredentialEnvelope; keyVersion: string } {
  const key = keyRing.keys.get(keyRing.activeVersion);
  if (!key) throw keyUnavailable(`Active encryption key version '${keyRing.activeVersion}' is missing`);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ENVELOPE_ALGORITHM, key, iv);
  cipher.setAAD(buildAad(context));
  const payload = Buffer.from(JSON.stringify(plaintext), 'utf8');
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    keyVersion: keyRing.activeVersion,
    envelope: {
      alg: ENVELOPE_ALGORITHM,
      v: ENVELOPE_VERSION,
      key_version: keyRing.activeVersion,
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      ciphertext: encrypted.toString('hex'),
    },
  };
}

export function decryptCredentialEnvelope(
  context: CredentialContext,
  rawEnvelope: unknown,
  keyRing: CredentialKeyRing = loadCredentialKeyRing(),
): Record<string, unknown> {
  const parsed = credentialEnvelopeSchema.safeParse(rawEnvelope);
  if (!parsed.success) throw integrityError();
  const envelope = parsed.data;
  const key = keyRing.keys.get(envelope.key_version);
  if (!key) {
    throw keyUnavailable(`Required encryption key version '${envelope.key_version}' is unavailable`);
  }
  try {
    const decipher = createDecipheriv(ENVELOPE_ALGORITHM, key, Buffer.from(envelope.iv, 'hex'));
    decipher.setAAD(buildAad(context));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'hex')),
      decipher.final(),
    ]);
    const result = z.record(z.string(), z.unknown()).parse(JSON.parse(decrypted.toString('utf8')));
    return result;
  } catch {
    throw integrityError();
  }
}
