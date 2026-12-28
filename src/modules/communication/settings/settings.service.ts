import { z } from 'zod';
import { adminDb, type DbClient } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  channel, defaultStoredPolicy, mergePolicy, preferencesSchema, resolveEffectivePolicy, storedPolicySchema,
  type preferencesPatch, type settingsPatch,
} from './policy.js';

export const databaseError = () => new AppError(500, 'COMMUNICATION_DATABASE_ERROR', 'Unable to access communication policy');
const conflict = () => new AppError(409, 'VERSION_CONFLICT', 'Communication policy changed. Reload and retry.');
const columns = 'version,updated_at,updated_by_member_id,channels,categories,category_channels,events,reminders,quiet_hours,guardians,low_credit_threshold_micro_paise' as const;

export async function loadSettings(instituteId: string, db: DbClient = adminDb()) {
  const [institute, settings] = await Promise.all([
    db.from('institutes').select('status,timezone,settings').eq('id', instituteId).maybeSingle(),
    db.from('communication_settings').select(columns).eq('institute_id', instituteId).maybeSingle(),
  ]);
  if (institute.error || settings.error) throw databaseError();
  if (!institute.data) return null;
  const row = settings.data;
  const base = { timezone: institute.data.timezone, status: institute.data.status };
  if (!row) {
    const storedPolicy = defaultStoredPolicy(institute.data.settings);
    return { ...base, policy: resolveEffectivePolicy(storedPolicy), storedPolicy, version: 0, updated_at: null, updated_by_member_id: null, low_credit_threshold_micro_paise: null };
  }
  const { version, updated_at, updated_by_member_id, low_credit_threshold_micro_paise, ...value } = row;
  const parsed = storedPolicySchema.safeParse(value);
  if (!parsed.success) throw databaseError();
  return { ...base, policy: resolveEffectivePolicy(parsed.data), storedPolicy: parsed.data, version, updated_at, updated_by_member_id, low_credit_threshold_micro_paise };
}

function formatSettingsResponse(
  storedPolicy: ReturnType<typeof defaultStoredPolicy>,
  meta: { timezone: string; version: number; updated_at: string | null; updated_by_member_id: string | null; low_credit_threshold_micro_paise: number | null },
) {
  return {
    ...resolveEffectivePolicy(storedPolicy),
    overrides: {
      category_channels: storedPolicy.category_channels,
      events: storedPolicy.events,
      reminders: storedPolicy.reminders,
    },
    ...meta,
  };
}

export async function manageSettings(db: DbClient, instituteId: string, memberId: string,
  changes?: z.infer<typeof settingsPatch>, replaceReminders = false) {
  const current = await loadSettings(instituteId, db);
  if (!current || current.status !== 'active') throw new AppError(403, 'INSTITUTE_UNAVAILABLE', 'Active institute required');
  const { timezone, version, storedPolicy, updated_at, updated_by_member_id, low_credit_threshold_micro_paise } = current;
  if (!changes) return formatSettingsResponse(storedPolicy, { timezone, version, updated_at, updated_by_member_id, low_credit_threshold_micro_paise });
  if (changes.expected_version !== version) throw conflict();
  // Merge against persisted overrides only so untouched default event policies are never frozen into DB rows.
  const values = { ...mergePolicy(storedPolicy, changes, replaceReminders),
    low_credit_threshold_micro_paise: changes.low_credit_threshold_micro_paise === undefined
      ? low_credit_threshold_micro_paise : changes.low_credit_threshold_micro_paise,
    updated_by_member_id: memberId, version: version + 1 };
  const table = adminDb().from('communication_settings');
  const write = version === 0 ? table.insert({ ...values, institute_id: instituteId })
    : table.update(values).eq('institute_id', instituteId).eq('version', version);
  const { data, error } = await write.select(columns).maybeSingle();
  if (error?.code === '23505' || (!error && !data)) throw conflict();
  if (error || !data) throw databaseError();
  const { version: nextVersion, updated_at: nextUpdatedAt, updated_by_member_id: nextUpdatedBy,
    low_credit_threshold_micro_paise: nextThreshold, ...rawPolicy } = data;
  const parsed = storedPolicySchema.safeParse(rawPolicy);
  if (!parsed.success) throw databaseError();
  return formatSettingsResponse(parsed.data, {
    version: nextVersion,
    updated_at: nextUpdatedAt,
    updated_by_member_id: nextUpdatedBy,
    timezone,
    low_credit_threshold_micro_paise: nextThreshold,
  });
}

export type Subject = { instituteId: string; id: string; kind: 'student' | 'member' };
const tableFor = (subject: Subject) => subject.kind === 'member' ? 'institute_members' : 'students';
const legacyObject = z.record(z.string(), z.json());
export function readPreferences(raw: unknown) {
  const legacy = legacyObject.parse(raw ?? {});
  const defaults = Object.fromEntries(channel.options.flatMap(key => {
    const flag = legacy[`${key}_enabled`] ?? legacy[key];
    return typeof flag === 'boolean' ? [[key, flag]] : [];
  }));
  const saved = preferencesSchema.safeParse(legacy.communication_v1);
  if (!saved.success && legacy.communication_v1 !== undefined) throw databaseError();
  return preferencesSchema.parse({ version: 1, updated_at: saved.data?.updated_at ?? null,
    channels: { ...defaults, ...saved.data?.channels }, categories: saved.data?.categories ?? {} });
}

export async function selfPreferences(subject: Subject, authId: string, patch?: z.infer<typeof preferencesPatch>) {
  const table = () => adminDb().from(tableFor(subject));
  const { data, error } = await table().select('notification_preferences,updated_at')
    .eq('institute_id', subject.instituteId).eq('id', subject.id).eq('auth_id', authId).eq('status', 'active').maybeSingle();
  if (error) throw databaseError();
  if (!data) throw new AppError(404, 'NOT_FOUND', 'Recipient unavailable');
  const legacy = legacyObject.parse(data.notification_preferences);
  const current = readPreferences(legacy);
  if (!patch) return current;
  const value = { version: 1, updated_at: new Date().toISOString(),
    channels: { ...current.channels, ...patch.channels }, categories: { ...current.categories, ...patch.categories } };
  const result = await table().update({ notification_preferences: { ...legacy, communication_v1: value } })
    .eq('institute_id', subject.instituteId).eq('id', subject.id).eq('auth_id', authId)
    .eq('status', 'active').eq('updated_at', data.updated_at).select('id').maybeSingle();
  if (result.error) throw databaseError();
  if (!result.data) throw conflict();
  return value;
}
