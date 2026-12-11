import { adminDb, userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import type { Database, Json } from '../../types/supabase.js';
import { resolveWorkspaceStatesForInstitutes } from '../platform/subscriptions/index.js';
import type {
  CreateAdditionalInstituteInput,
  RegisterInstituteInput,
  SetupInstituteInput,
  UpdateInstituteInput,
} from './institutes.schema.js';
import type {
  AdditionalInstituteResult,
  BranchAccessType,
  Institute,
  InstituteStatus,
  InstituteWithMembership,
  MemberStatus,
  RegisterInstituteResult,
  WorkspaceState,
} from './institutes.types.js';

type InstituteRow = Database['public']['Tables']['institutes']['Row'];
type MemberRow = Database['public']['Tables']['institute_members']['Row'];

const INSTITUTE_FIELDS =
  'id, owner_member_id, code, slug, name, legal_name, description, email, phone, gstin, address, city, state, postal_code, country_code, timezone, currency, branding, settings, status, created_at, updated_at';

const MEMBER_SUMMARY_FIELDS = 'id, institute_id, first_name, last_name, branch_access_type, status';

/**
 * Initial workspace state until platform subscription & entitlement tables are implemented.
 * Unsubscribed institutes can access the CRM dashboard; real business operations remain restricted.
 */
export const getInitialWorkspaceState = (): WorkspaceState => ({
  subscription_status: 'unsubscribed',
  crm_dashboard_access: true,
  business_operations_enabled: false,
});

const toInstitute = (row: InstituteRow): Institute => ({
  ...row,
  status: row.status as InstituteStatus,
});

const toWithMembership = (
  institute: InstituteRow,
  member: Pick<MemberRow, 'id' | 'institute_id' | 'first_name' | 'last_name' | 'branch_access_type' | 'status'> | undefined,
  workspaceState?: WorkspaceState,
): InstituteWithMembership => ({
  ...toInstitute(institute),
  membership: member
    ? {
        id: member.id,
        first_name: member.first_name,
        last_name: member.last_name,
        branch_access_type: member.branch_access_type as BranchAccessType,
        status: member.status as MemberStatus,
        is_owner: institute.owner_member_id === member.id,
      }
    : null,
  workspace_state: workspaceState ?? getInitialWorkspaceState(),
});

export const registerInstituteRpc = async (
  input: RegisterInstituteInput,
  activationTokenHash: string,
  activationExpiresAt: string,
): Promise<Omit<RegisterInstituteResult, 'workspace_state' | 'activation_required'>> => {
  const { data, error } = await adminDb().rpc('register_institute', {
    p_first_name: input.first_name,
    p_last_name: input.last_name,
    p_email: input.email,
    p_phone: input.phone,
    p_institute_name: input.institute_name,
    p_city: input.city,
    p_state: input.state,
    p_activation_token_hash: activationTokenHash,
    p_activation_expires_at: activationExpiresAt,
  });

  if (error) {
    if (error.code === '23505') {
      if (
        error.message.includes('uq_institute_auth_email') ||
        error.message.includes('uq_institute_auth_phone')
      ) {
        throw new AppError(
          409,
          'ACCOUNT_ALREADY_EXISTS',
          'An account with this email or phone already exists',
        );
      }
      throw new AppError(409, 'INSTITUTE_CONFLICT', 'Institute identifier already exists');
    }
    if (error.code === '23514' || error.code === '22P02') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid institute registration data');
    }
    throw error;
  }

  return data as unknown as Omit<RegisterInstituteResult, 'workspace_state' | 'activation_required'>;
};

export const createAdditionalInstituteRpc = async (
  authId: string,
  input: CreateAdditionalInstituteInput,
  enforceEntitlement: boolean = true,
): Promise<Omit<AdditionalInstituteResult, 'workspace_state'>> => {
  const { data, error } = await adminDb().rpc('create_additional_institute', {
    p_auth_id: authId,
    p_name: input.name,
    p_owner_first_name: input.owner?.first_name ?? undefined,
    p_owner_last_name: input.owner?.last_name ?? undefined,
    p_slug: input.slug ?? undefined,
    p_legal_name: input.legal_name ?? undefined,
    p_description: input.description ?? undefined,
    p_email: input.email ?? undefined,
    p_phone: input.phone ?? undefined,
    p_gstin: input.gstin ?? undefined,
    p_address: input.address ?? undefined,
    p_city: input.city ?? undefined,
    p_state: input.state ?? undefined,
    p_postal_code: input.postal_code ?? undefined,
    p_country_code: input.country_code,
    p_timezone: input.timezone,
    p_currency: input.currency,
    p_branch_name: input.default_branch.name,
    p_branch_code: input.default_branch.code,
    p_enforce_entitlement: enforceEntitlement,
  });

  if (error) {
    if (error.code === 'P0001' && error.message.includes('ONBOARDING_REQUIRED')) {
      throw new AppError(
        403,
        'ONBOARDING_REQUIRED',
        'Complete initial onboarding before creating additional institutes',
      );
    }
    if (error.code === '23505') {
      if (error.message.includes('uq_institutes_slug')) {
        throw new AppError(409, 'INSTITUTE_SLUG_TAKEN', 'Institute slug is already in use');
      }
      throw new AppError(409, 'INSTITUTE_CONFLICT', 'Institute code or identifier already exists');
    }
    if (error.code === '42501') {
      if (
        error.message.includes('SUBSCRIPTION_REQUIRED') ||
        error.message.includes('ENTITLEMENT_DISABLED') ||
        error.message.includes('ENTITLEMENT_LIMIT_EXCEEDED')
      ) {
        throw new AppError(
          403,
          error.message.includes('ENTITLEMENT_LIMIT_EXCEEDED')
            ? 'ENTITLEMENT_LIMIT_EXCEEDED'
            : 'SUBSCRIPTION_ENTITLEMENT_REQUIRED',
          error.message.includes('ENTITLEMENT_LIMIT_EXCEEDED')
            ? 'Purchased institute limit reached for your active subscription'
            : 'An active subscription with multi-institute entitlement is required to create additional institutes',
        );
      }
      throw new AppError(403, 'ACCOUNT_NOT_ACTIVE', 'Active authentication account is required');
    }
    if (error.code === '23514' || error.code === '22P02') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid institute data');
    }
    throw error;
  }

  return data as unknown as Omit<AdditionalInstituteResult, 'workspace_state'>;
};

/** Aggregates active & owned institute counts for onboarding/eligibility checks without pagination limits. */
export const getMyOnboardingCounts = async (
  accessToken: string,
): Promise<{ total_count: number; active_count: number; owned_count: number }> => {
  const { data, error } = await userDb(accessToken).rpc('get_my_institute_onboarding_counts');
  if (error) throw error;
  const counts = (data ?? {}) as {
    total_count?: number;
    active_count?: number;
    owned_count?: number;
  };
  return {
    total_count: Number(counts.total_count ?? 0),
    active_count: Number(counts.active_count ?? 0),
    owned_count: Number(counts.owned_count ?? 0),
  };
};

/** Queries institutes associated with the authenticated caller via RLS-enforced userDb. */
export const listUserInstitutes = async (
  accessToken: string,
  authId: string,
  filters: { status?: 'pending' | 'active' | 'suspended'; limit: number; offset: number },
): Promise<{ institutes: InstituteWithMembership[]; total: number }> => {
  const db = userDb(accessToken);

  let query = db
    .from('institutes')
    .select(INSTITUTE_FIELDS, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) {
    query = query.eq('status', filters.status);
  }

  const { data: institutes, count, error } = await query;
  if (error) throw error;
  if (!institutes.length) {
    return { institutes: [], total: count ?? 0 };
  }

  const instituteIds = institutes.map((i) => i.id);
  const [{ data: memberships, error: memberError }, stateMap] = await Promise.all([
    db
      .from('institute_members')
      .select(MEMBER_SUMMARY_FIELDS)
      .in('institute_id', instituteIds)
      .eq('auth_id', authId)
      .eq('status', 'active'),
    resolveWorkspaceStatesForInstitutes(institutes),
  ]);

  if (memberError) throw memberError;

  const memberByInstitute = new Map(memberships.map((m) => [m.institute_id, m]));
  return {
    institutes: institutes.map((inst) =>
      toWithMembership(inst, memberByInstitute.get(inst.id), stateMap.get(inst.id)),
    ),
    total: count ?? institutes.length,
  };
};

/** Retrieves a single associated institute via RLS-enforced userDb. */
export const findUserInstituteById = async (
  accessToken: string,
  authId: string,
  instituteId: string,
): Promise<InstituteWithMembership | null> => {
  const db = userDb(accessToken);

  const { data: institute, error } = await db
    .from('institutes')
    .select(INSTITUTE_FIELDS)
    .eq('id', instituteId)
    .maybeSingle();

  if (error) throw error;
  if (!institute) return null;

  const [{ data: member, error: memberError }, stateMap] = await Promise.all([
    db
      .from('institute_members')
      .select(MEMBER_SUMMARY_FIELDS)
      .eq('institute_id', instituteId)
      .eq('auth_id', authId)
      .eq('status', 'active')
      .maybeSingle(),
    resolveWorkspaceStatesForInstitutes([institute]),
  ]);

  if (memberError) throw memberError;
  return toWithMembership(institute, member ?? undefined, stateMap.get(institute.id));
};

export const resolveSingleWorkspaceState = async (institute: {
  id: string;
  owner_member_id: string;
  status: string;
}): Promise<WorkspaceState> => {
  const map = await resolveWorkspaceStatesForInstitutes([institute]);
  return map.get(institute.id) ?? getInitialWorkspaceState();
};

/** Completes initial setup for a pending institute owned by the caller and activates it. */
export const completeInstituteSetup = async (input: {
  instituteId: string;
  ownerMemberId: string;
  existingSettings: Json;
  patch: SetupInstituteInput;
  membership: InstituteWithMembership['membership'];
}): Promise<InstituteWithMembership> => {
  const settingsObj =
    input.existingSettings && typeof input.existingSettings === 'object' && !Array.isArray(input.existingSettings)
      ? input.existingSettings
      : {};

  const nextSettings: Json = {
    ...settingsObj,
    onboarding: {
      completed: true,
      completed_at: new Date().toISOString(),
    },
  };

  const { data, error } = await adminDb()
    .from('institutes')
    .update({
      ...(input.patch.name !== undefined ? { name: input.patch.name } : {}),
      ...(input.patch.slug !== undefined ? { slug: input.patch.slug } : {}),
      ...(input.patch.legal_name !== undefined ? { legal_name: input.patch.legal_name } : {}),
      ...(input.patch.description !== undefined ? { description: input.patch.description } : {}),
      ...(input.patch.email !== undefined ? { email: input.patch.email } : {}),
      ...(input.patch.phone !== undefined ? { phone: input.patch.phone } : {}),
      ...(input.patch.gstin !== undefined ? { gstin: input.patch.gstin } : {}),
      ...(input.patch.address !== undefined ? { address: input.patch.address } : {}),
      ...(input.patch.city !== undefined ? { city: input.patch.city } : {}),
      ...(input.patch.state !== undefined ? { state: input.patch.state } : {}),
      ...(input.patch.postal_code !== undefined ? { postal_code: input.patch.postal_code } : {}),
      ...(input.patch.country_code !== undefined ? { country_code: input.patch.country_code } : {}),
      ...(input.patch.timezone !== undefined ? { timezone: input.patch.timezone } : {}),
      ...(input.patch.currency !== undefined ? { currency: input.patch.currency } : {}),
      settings: nextSettings,
      status: 'active',
    })
    .eq('id', input.instituteId)
    .eq('owner_member_id', input.ownerMemberId)
    .eq('status', 'pending')
    .select(INSTITUTE_FIELDS)
    .maybeSingle();

  if (error) {
    if (error.code === '23505' && error.message.includes('uq_institutes_slug')) {
      throw new AppError(409, 'INSTITUTE_SLUG_TAKEN', 'Institute slug is already in use');
    }
    if (error.code === '23514') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid institute setup data');
    }
    throw error;
  }

  if (!data) {
    throw new AppError(409, 'SETUP_ALREADY_COMPLETED', 'Institute setup has already been completed');
  }

  const workspaceState = await resolveSingleWorkspaceState(data);
  return {
    ...toInstitute(data),
    membership: input.membership,
    workspace_state: workspaceState,
  };
};

const isJsonObject = (value: Json | undefined): value is Record<string, Json | undefined> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

const mergeJsonSection = (
  existing: Record<string, Json | undefined>,
  patch: Record<string, unknown>,
): Record<string, Json | undefined> => {
  const next: Record<string, Json | undefined> = { ...existing };
  for (const [key, val] of Object.entries(patch)) {
    if (val === undefined) continue;
    if (val === null) {
      delete next[key];
      continue;
    }
    next[key] = val as Json;
  }
  return next;
};

const mergeBranding = (
  existing: Json,
  patch: NonNullable<UpdateInstituteInput['branding']>,
): NonNullable<Json> => {
  const base = isJsonObject(existing) ? existing : {};
  return mergeJsonSection(base, patch as Record<string, unknown>) as NonNullable<Json>;
};

const mergeSettings = (
  existing: Json,
  patch: NonNullable<UpdateInstituteInput['settings']>,
): NonNullable<Json> => {
  const base = isJsonObject(existing) ? existing : {};
  const next: Record<string, Json | undefined> = { ...base };

  for (const sectionKey of ['academic', 'communication', 'reminders', 'operations'] as const) {
    const sectionPatch = patch[sectionKey];
    if (sectionPatch === undefined) continue;
    const existingSection = isJsonObject(base[sectionKey]) ? base[sectionKey] : {};
    next[sectionKey] = mergeJsonSection(
      existingSection,
      sectionPatch as Record<string, unknown>,
    ) as Json;
  }

  // Always preserve system-managed onboarding metadata.
  if (base.onboarding !== undefined) {
    next.onboarding = base.onboarding;
  }

  return next as NonNullable<Json>;
};

/** Updates mutable institute profile, branding, and settings via RLS-enforced userDb. */
export const updateInstituteProfile = async (
  accessToken: string,
  instituteId: string,
  input: {
    existingBranding: Json;
    existingSettings: Json;
    patch: UpdateInstituteInput;
    membership: InstituteWithMembership['membership'];
  },
): Promise<InstituteWithMembership> => {
  const updates: Database['public']['Tables']['institutes']['Update'] = {
    ...(input.patch.name !== undefined ? { name: input.patch.name } : {}),
    ...(input.patch.legal_name !== undefined ? { legal_name: input.patch.legal_name } : {}),
    ...(input.patch.description !== undefined ? { description: input.patch.description } : {}),
    ...(input.patch.email !== undefined ? { email: input.patch.email } : {}),
    ...(input.patch.phone !== undefined ? { phone: input.patch.phone } : {}),
    ...(input.patch.gstin !== undefined ? { gstin: input.patch.gstin } : {}),
    ...(input.patch.address !== undefined ? { address: input.patch.address } : {}),
    ...(input.patch.city !== undefined ? { city: input.patch.city } : {}),
    ...(input.patch.state !== undefined ? { state: input.patch.state } : {}),
    ...(input.patch.postal_code !== undefined ? { postal_code: input.patch.postal_code } : {}),
    ...(input.patch.country_code !== undefined ? { country_code: input.patch.country_code } : {}),
    ...(input.patch.timezone !== undefined ? { timezone: input.patch.timezone } : {}),
    ...(input.patch.currency !== undefined ? { currency: input.patch.currency } : {}),
    ...(input.patch.branding !== undefined
      ? { branding: mergeBranding(input.existingBranding, input.patch.branding) }
      : {}),
    ...(input.patch.settings !== undefined
      ? { settings: mergeSettings(input.existingSettings, input.patch.settings) }
      : {}),
  };

  const { data, error } = await userDb(accessToken)
    .from('institutes')
    .update(updates)
    .eq('id', instituteId)
    .eq('status', 'active')
    .select(INSTITUTE_FIELDS)
    .maybeSingle();

  if (error) {
    if (error.code === '42501') {
      throw new AppError(403, 'PERMISSION_DENIED', 'You do not have permission to update this institute');
    }
    if (error.code === '23514' || error.code === '22P02') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid institute profile update data');
    }
    throw error;
  }

  if (!data) {
    throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
  }

  const workspaceState = await resolveSingleWorkspaceState(data);
  return {
    ...toInstitute(data),
    membership: input.membership,
    workspace_state: workspaceState,
  };
};
