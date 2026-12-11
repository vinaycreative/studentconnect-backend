import { adminDb } from '../../src/config/db.js';

export const getRegistrationRefs = async (email: string) => {
  const normalizedEmail = email.trim().toLowerCase();
  const { data: account, error: accountError } = await adminDb()
    .from('institute_auth')
    .select('id')
    .eq('email', normalizedEmail)
    .single();
  if (accountError || !account) throw accountError ?? new Error('Registration account not found');

  const { data: institute, error: instituteError } = await adminDb()
    .from('institutes')
    .select('id')
    .eq('email', normalizedEmail)
    .single();
  if (instituteError || !institute) throw instituteError ?? new Error('Registered institute not found');

  const { data: membership, error: membershipError } = await adminDb()
    .from('institute_members')
    .select('id')
    .eq('auth_id', account.id)
    .eq('institute_id', institute.id)
    .single();
  if (membershipError || !membership) {
    throw membershipError ?? new Error('Registration membership not found');
  }

  const { data: branch, error: branchError } = await adminDb()
    .from('institute_branches')
    .select('id')
    .eq('institute_id', institute.id)
    .eq('is_default', true)
    .single();
  if (branchError || !branch) throw branchError ?? new Error('Registration branch not found');

  return {
    authId: account.id,
    instituteId: institute.id,
    ownerMemberId: membership.id,
    mainBranchId: branch.id,
  };
};

/**
 * Keeps legacy subscription-gating fixtures explicitly unsubscribed now that
 * account activation claims the approved one-time trial automatically.
 */
export const retireTrialForFixture = async (authId: string): Promise<void> => {
  const { data: trial, error: findError } = await adminDb()
    .from('platform_subscriptions')
    .select('id')
    .eq('owner_auth_id', authId)
    .eq('status', 'trial')
    .maybeSingle();
  if (findError) throw findError;
  if (!trial) return;

  const { error } = await adminDb()
    .from('platform_subscriptions')
    .update({
      status: 'superseded',
      cancellation_reason: 'TEST_FIXTURE_UNSUBSCRIBED',
    })
    .eq('id', trial.id);
  if (error) throw error;
};
