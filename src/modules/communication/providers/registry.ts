import { isIP } from 'node:net';
import { z } from 'zod';
import { env } from '../../../config/env.js';

export const EXTERNAL_CHANNELS = ['email', 'sms', 'whatsapp'] as const;
export const PROVIDER_IDS = ['smtp', 'resend', 'ses', 'msg91', 'meta_cloud'] as const;
export const OWNERSHIP_MODELS = ['managed', 'institute'] as const;
export const PROVIDER_STATUSES = ['draft', 'validated', 'verified', 'active', 'disabled', 'invalid'] as const;

export const externalChannelSchema = z.enum(EXTERNAL_CHANNELS);
export const providerIdSchema = z.enum(PROVIDER_IDS);
export const ownershipModelSchema = z.enum(OWNERSHIP_MODELS);
export const providerStatusSchema = z.enum(PROVIDER_STATUSES);

export type ExternalChannel = z.infer<typeof externalChannelSchema>;
export type ProviderId = z.infer<typeof providerIdSchema>;
export type OwnershipModel = z.infer<typeof ownershipModelSchema>;
export type ProviderStatus = z.infer<typeof providerStatusSchema>;

export const isSimulatedProvidersAllowed = (): boolean => {
  const raw = env.COMMUNICATION_SIMULATED_PROVIDERS_ENABLED?.trim().toLowerCase();
  if (raw === 'true') return env.NODE_ENV !== 'production';
  if (raw === 'false') return false;
  return env.NODE_ENV !== 'production';
};

const SENSITIVE_KEY_PATTERN = /(pass(word)?|secret|token|api[-_]?key|auth[-_]?key|private[-_]?key|credential|bearer|signature)/i;

const rejectSensitiveKeys = (obj: Record<string, unknown>, ctx: z.RefinementCtx) => {
  for (const key of Object.keys(obj)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      ctx.addIssue({ code: 'custom', path: [key], message: 'Sensitive credential fields are not allowed in non-secret configuration' });
    }
  }
};

const isPrivateOrLocalHost = (host: string): boolean => {
  const lower = host.trim().toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.local')) return true;
  const ipVersion = isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map(Number);
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (ipVersion === 6) {
    return lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:');
  }
  return false;
};

const smtpConfigSchema = z.strictObject({
  host: z.string().trim().min(1).max(255).refine((host) => !/[\s/@:?#*]/.test(host), 'Invalid SMTP hostname'),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean().default(true),
  require_tls: z.boolean().default(true),
  connection_timeout_ms: z.number().int().min(1000).max(30_000).default(10_000),
}).superRefine((cfg, ctx) => {
  if (!isSimulatedProvidersAllowed() && isPrivateOrLocalHost(cfg.host)) {
    ctx.addIssue({ code: 'custom', path: ['host'], message: 'Private or loopback SMTP hosts are not permitted' });
  }
  rejectSensitiveKeys(cfg, ctx);
});

const smtpCredentialsSchema = z.strictObject({
  username: z.string().trim().min(1).max(256),
  password: z.string().min(1).max(512),
});

const resendConfigSchema = z.strictObject({
  sending_domain: z.string().trim().min(3).max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i, 'Invalid sending domain'),
  account_ref: z.string().trim().min(1).max(128).optional(),
  daily_quota_limit: z.number().int().positive().max(10_000_000).optional(),
  monthly_quota_limit: z.number().int().positive().max(100_000_000).optional(),
  rate_limit_per_second: z.number().int().positive().max(10_000).optional(),
}).superRefine(rejectSensitiveKeys);

const resendCredentialsSchema = z.strictObject({
  api_key: z.string().trim().min(10).max(256),
  webhook_signing_secret: z.string().trim().min(24).max(512).optional(),
});

const sesConfigSchema = z.strictObject({
  region: z.string().regex(/^[a-z]{2}-[a-z]+-[0-9]$/, 'Invalid AWS region'),
  configuration_set: z.string().trim().min(1).max(128).optional(),
}).superRefine(rejectSensitiveKeys);

const sesCredentialsSchema = z.strictObject({
  access_key_id: z.string().trim().min(16).max(128),
  secret_access_key: z.string().min(16).max(256),
});

const msg91SmsConfigSchema = z.strictObject({
  route: z.enum(['transactional', 'promotional']).default('transactional'),
  country_code: z.string().regex(/^[0-9]{1,4}$/).default('91'),
  region: z.string().regex(/^[A-Z]{2}$/, 'Invalid ISO country/region code').default('IN'),
  dlt_entity_id: z.string().trim().regex(/^\d{10,25}$/, 'DLT Principal Entity ID must be numeric (10-25 digits)').optional(),
  daily_quota_limit: z.number().int().positive().max(10_000_000).optional(),
  monthly_quota_limit: z.number().int().positive().max(100_000_000).optional(),
  rate_limit_per_second: z.number().int().positive().max(10_000).optional(),
}).superRefine(rejectSensitiveKeys);

const msg91WhatsAppConfigSchema = z.strictObject({
  account_ref: z.string().trim().min(1).max(128).optional(),
  integrated_number: z.string().trim().min(8).max(16).regex(/^\+?[0-9]{8,15}$/).optional(),
  // Retained as optional legacy fields for already stored draft configurations.
  integrated_number_id: z.string().trim().min(1).max(64).optional(),
  namespace: z.string().trim().min(1).max(128).optional(),
  rate_limit_per_second: z.number().int().positive().max(10_000).optional(),
  daily_quota_limit: z.number().int().positive().max(10_000_000).optional(),
  monthly_quota_limit: z.number().int().positive().max(100_000_000).optional(),
}).superRefine(rejectSensitiveKeys);

const msg91CredentialsSchema = z.strictObject({
  auth_key: z.string().trim().min(8).max(256),
  webhook_secret: z.string().trim().min(24).max(256).optional(),
});

const metaCloudConfigSchema = z.strictObject({
  api_version: z.string().regex(/^v[0-9]{2}\.0$/, 'Invalid Meta Graph API version').default('v27.0'),
  waba_id: z.string().regex(/^[0-9]{5,32}$/, 'Invalid WhatsApp Business Account ID'),
  account_ref: z.string().trim().min(1).max(128).optional(),
  // Existing provider configs may still carry the sender ID here; new configs use sender identity refs.
  phone_number_id: z.string().regex(/^[0-9]{5,32}$/, 'Invalid WhatsApp phone number ID').optional(),
  rate_limit_per_second: z.number().int().positive().max(10_000).optional(),
  daily_quota_limit: z.number().int().positive().max(10_000_000).optional(),
  monthly_quota_limit: z.number().int().positive().max(100_000_000).optional(),
}).superRefine(rejectSensitiveKeys);

const metaCloudCredentialsSchema = z.strictObject({
  access_token: z.string().trim().min(16).max(1024),
  app_secret: z.string().trim().min(16).max(256).optional(),
  webhook_verify_token: z.string().trim().min(24).max(256).optional(),
});

export interface ProviderRegistryEntry {
  provider: ProviderId;
  channel: ExternalChannel;
  supportedOwnershipModels: readonly OwnershipModel[];
  requiredCredentialFields: readonly string[];
  optionalCredentialFields: readonly string[];
  supportsCallbacks: boolean;
  supportsTemplates: boolean;
  integrationStatus: 'adapter_ready_dispatch_disabled' | 'deferred' | 'not_implemented';
  configSchema: z.ZodType<Record<string, unknown>>;
  credentialsSchema: z.ZodType<Record<string, unknown>>;
}

export const PROVIDER_REGISTRY: readonly ProviderRegistryEntry[] = [
  {
    provider: 'resend',
    channel: 'email',
    supportedOwnershipModels: ['managed', 'institute'],
    requiredCredentialFields: ['api_key'],
    optionalCredentialFields: ['webhook_signing_secret'],
    supportsCallbacks: true,
    supportsTemplates: false,
    integrationStatus: 'adapter_ready_dispatch_disabled',
    configSchema: resendConfigSchema,
    credentialsSchema: resendCredentialsSchema,
  },
  {
    provider: 'smtp',
    channel: 'email',
    supportedOwnershipModels: ['managed', 'institute'],
    requiredCredentialFields: ['username', 'password'],
    optionalCredentialFields: [],
    supportsCallbacks: false,
    supportsTemplates: false,
    integrationStatus: 'adapter_ready_dispatch_disabled',
    configSchema: smtpConfigSchema,
    credentialsSchema: smtpCredentialsSchema,
  },
  {
    provider: 'ses',
    channel: 'email',
    supportedOwnershipModels: ['managed', 'institute'],
    requiredCredentialFields: ['access_key_id', 'secret_access_key'],
    optionalCredentialFields: [],
    supportsCallbacks: false,
    supportsTemplates: true,
    integrationStatus: 'deferred',
    configSchema: sesConfigSchema,
    credentialsSchema: sesCredentialsSchema,
  },
  {
    provider: 'msg91',
    channel: 'sms',
    supportedOwnershipModels: ['managed', 'institute'],
    requiredCredentialFields: ['auth_key'],
    optionalCredentialFields: ['webhook_secret'],
    supportsCallbacks: true,
    supportsTemplates: true,
    integrationStatus: 'adapter_ready_dispatch_disabled',
    configSchema: msg91SmsConfigSchema,
    credentialsSchema: msg91CredentialsSchema,
  },
  {
    provider: 'meta_cloud',
    channel: 'whatsapp',
    supportedOwnershipModels: ['managed', 'institute'],
    requiredCredentialFields: ['access_token'],
    optionalCredentialFields: ['app_secret', 'webhook_verify_token'],
    supportsCallbacks: true,
    supportsTemplates: true,
    integrationStatus: 'adapter_ready_dispatch_disabled',
    configSchema: metaCloudConfigSchema,
    credentialsSchema: metaCloudCredentialsSchema,
  },
  {
    provider: 'msg91',
    channel: 'whatsapp',
    supportedOwnershipModels: ['managed', 'institute'],
    requiredCredentialFields: ['auth_key'],
    optionalCredentialFields: ['webhook_secret'],
    supportsCallbacks: true,
    supportsTemplates: true,
    integrationStatus: 'adapter_ready_dispatch_disabled',
    configSchema: msg91WhatsAppConfigSchema,
    credentialsSchema: msg91CredentialsSchema,
  },
];

export function lookupProvider(channel: ExternalChannel, provider: ProviderId): ProviderRegistryEntry | null {
  return PROVIDER_REGISTRY.find((entry) => entry.channel === channel && entry.provider === provider) ?? null;
}

export function describeSupportedProviders() {
  return PROVIDER_REGISTRY.map((entry) => ({
    provider: entry.provider,
    channel: entry.channel,
    supported_ownership_models: entry.supportedOwnershipModels,
    required_credential_fields: entry.requiredCredentialFields,
    optional_credential_fields: entry.optionalCredentialFields,
    supports_callbacks: entry.supportsCallbacks,
    supports_templates: entry.supportsTemplates,
    integration_status: entry.integrationStatus,
  }));
}

export function validateProviderConfig(
  entry: ProviderRegistryEntry,
  config: unknown,
  opts: { allowSimulatedHost?: boolean } = {},
) {
  const parsed = entry.configSchema.safeParse(config);
  if (!parsed.success) {
    // Never include raw input values in error details.
    return {
      ok: false as const,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    };
  }
  if (
    entry.provider === 'smtp'
    && !opts.allowSimulatedHost
    && !isSimulatedProvidersAllowed()
    && typeof parsed.data.host === 'string'
    && isPrivateOrLocalHost(parsed.data.host)
  ) {
    return { ok: false as const, issues: [{ path: 'host', message: 'Private or loopback SMTP hosts are not permitted' }] };
  }
  return { ok: true as const, data: parsed.data };
}

export function validateProviderCredentials(entry: ProviderRegistryEntry, credentials: unknown) {
  const parsed = entry.credentialsSchema.safeParse(credentials);
  if (!parsed.success) {
    return {
      ok: false as const,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    };
  }
  return { ok: true as const, data: parsed.data };
}
