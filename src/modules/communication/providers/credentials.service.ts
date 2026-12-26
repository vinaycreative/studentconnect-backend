import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Json } from '../../../types/supabase.js';
import {
  decryptCredentialEnvelope,
  encryptCredentialEnvelope,
  loadCredentialKeyRing,
  type CredentialContext,
  type CredentialKeyRing,
} from './crypto.js';
import type { ExternalChannel, OwnershipModel, ProviderId } from './registry.js';

type StoredCredentialRow = {
  id: string;
  ownership_model: string;
  institute_id: string | null;
  channel: string;
  provider: string;
  version: number;
  credentials_configured: boolean;
  credential_envelope: unknown;
  encryption_key_version: string | null;
};

export function contextFromRow(row: Pick<StoredCredentialRow, 'id' | 'ownership_model' | 'institute_id' | 'channel' | 'provider'>): CredentialContext {
  return {
    configId: row.id,
    ownershipModel: row.ownership_model as OwnershipModel,
    instituteId: row.institute_id,
    channel: row.channel as ExternalChannel,
    provider: row.provider as ProviderId,
  };
}

/**
 * Internal-only decryption boundary for authorized delivery adapters (COM-BE-12..14).
 * Never expose via HTTP routes, admin APIs, or logs. No in-memory plaintext caching.
 */
export async function decryptStoredProviderCredentials(
  configId: string,
  keyRing?: CredentialKeyRing,
): Promise<Record<string, unknown>> {
  const { data, error } = await adminDb()
    .from('communication_provider_configs')
    .select('id,ownership_model,institute_id,channel,provider,version,credentials_configured,credential_envelope,encryption_key_version')
    .eq('id', configId)
    .maybeSingle();
  if (error) throw new AppError(500, 'PROVIDER_DATABASE_ERROR', 'Unable to load provider configuration');
  if (!data || !data.credentials_configured || !data.credential_envelope) {
    throw new AppError(404, 'CREDENTIALS_NOT_CONFIGURED', 'Provider credentials are not configured');
  }
  return decryptCredentialEnvelope(contextFromRow(data), data.credential_envelope, keyRing);
}

/**
 * Atomically re-encrypts a single provider config's credentials to the active key version.
 * Uses version + encryption_key_version optimistic concurrency so concurrent credential
 * replacements are never overwritten by a stale rotation run.
 */
export async function rotateProviderConfigCredential(
  configId: string,
  options: { keyRing?: CredentialKeyRing; dryRun?: boolean } = {},
): Promise<{ configId: string; status: 'rotated' | 'skipped_current' | 'skipped_no_credentials' | 'conflict'; fromKeyVersion: string | null; toKeyVersion: string }> {
  const keyRing = options.keyRing ?? loadCredentialKeyRing();
  const db = adminDb();
  const { data, error } = await db
    .from('communication_provider_configs')
    .select('id,ownership_model,institute_id,channel,provider,version,credentials_configured,credential_envelope,encryption_key_version')
    .eq('id', configId)
    .maybeSingle();
  if (error) throw new AppError(500, 'PROVIDER_DATABASE_ERROR', 'Unable to load provider configuration');
  if (!data) throw new AppError(404, 'NOT_FOUND', 'Provider configuration not found');
  if (!data.credentials_configured || !data.credential_envelope || !data.encryption_key_version) {
    return { configId, status: 'skipped_no_credentials', fromKeyVersion: null, toKeyVersion: keyRing.activeVersion };
  }
  if (data.encryption_key_version === keyRing.activeVersion) {
    return { configId, status: 'skipped_current', fromKeyVersion: data.encryption_key_version, toKeyVersion: keyRing.activeVersion };
  }

  const context = contextFromRow(data);
  const plaintext = decryptCredentialEnvelope(context, data.credential_envelope, keyRing);
  const { envelope, keyVersion } = encryptCredentialEnvelope(context, plaintext, keyRing);

  if (options.dryRun) {
    return { configId, status: 'rotated', fromKeyVersion: data.encryption_key_version, toKeyVersion: keyVersion };
  }

  const { data: rotated, error: rpcError } = await db.rpc('service_rotate_provider_credential', {
    p_config_id: configId,
    p_expected_version: data.version,
    p_expected_key_version: data.encryption_key_version,
    p_new_envelope: envelope as unknown as NonNullable<Json>,
    p_new_key_version: keyVersion,
  });
  if (rpcError) throw new AppError(500, 'CREDENTIAL_ROTATION_FAILED', 'Unable to rotate provider credential');
  return {
    configId,
    status: rotated ? 'rotated' : 'conflict',
    fromKeyVersion: data.encryption_key_version,
    toKeyVersion: keyVersion,
  };
}
