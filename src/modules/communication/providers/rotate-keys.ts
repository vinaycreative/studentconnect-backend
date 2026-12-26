import { adminDb } from '../../../config/db.js';
import { logger } from '../../../shared/logger.js';
import { loadCredentialKeyRing } from './crypto.js';
import { rotateProviderConfigCredential } from './credentials.service.js';

/**
 * Internal CLI maintenance entrypoint for AES-256-GCM key rotation.
 * Usage: npx tsx src/modules/communication/providers/rotate-keys.ts [--dry-run]
 * Never exposed as a public HTTP endpoint.
 */
async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const keyRing = loadCredentialKeyRing();
  const { data, error } = await adminDb()
    .from('communication_provider_configs')
    .select('id,encryption_key_version')
    .eq('credentials_configured', true)
    .neq('encryption_key_version', keyRing.activeVersion);
  if (error) throw new Error('Unable to list provider configs requiring key rotation');

  let rotated = 0;
  let conflicts = 0;
  let failures = 0;
  for (const row of data ?? []) {
    try {
      const result = await rotateProviderConfigCredential(row.id, { keyRing, dryRun });
      if (result.status === 'rotated') rotated += 1;
      else if (result.status === 'conflict') conflicts += 1;
    } catch {
      failures += 1;
      logger.error({ providerConfigId: row.id, fromKeyVersion: row.encryption_key_version }, 'Provider credential rotation failed');
    }
  }
  logger.info({ dryRun, targetKeyVersion: keyRing.activeVersion, scanned: data?.length ?? 0, rotated, conflicts, failures }, 'Credential key rotation complete');
  if (failures > 0) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
