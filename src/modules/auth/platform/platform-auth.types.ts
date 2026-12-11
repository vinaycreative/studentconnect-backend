export type PlatformAuthStatus = 'pending' | 'active' | 'disabled';
export type PlatformRoleStatus = 'active' | 'inactive' | 'archived';

export interface PlatformAccount {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string;
  phone: string | null;
  avatar_url: string | null;
  email_verified_at: string | null;
  mfa_enabled_at: string | null;
  status: PlatformAuthStatus;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PlatformAccountWithSecrets extends PlatformAccount {
  password_hash: string | null;
  mfa_secret_encrypted: string | null;
  activation_token_expires_at: string | null;
}

export interface PlatformSession {
  id: string;
  auth_id: string;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
  last_used_at: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface PlatformSessionWithHash extends PlatformSession {
  refresh_token_hash: string;
}

export interface PlatformSessionView extends PlatformSession {
  is_current: boolean;
}

export interface PlatformRoleSummary {
  id: string;
  name: string;
  system_key: string | null;
}

export interface PlatformRole extends PlatformRoleSummary {
  description: string | null;
  status: PlatformRoleStatus;
  created_at: string;
  updated_at: string;
}

export interface PlatformPermission {
  id: string;
  key: string;
  module: string;
  description: string | null;
}

export interface PlatformRoleWithPermissions extends PlatformRole {
  permissions: PlatformPermission[];
}

export interface PlatformClientMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface PlatformOnboardingNotice {
  authId: string;
  email: string;
  token: string;
  expiresAt: string;
}

export type SendPlatformOnboardingFn = (
  notice: PlatformOnboardingNotice,
) => Promise<void> | void;

export interface PlatformTokenBundle {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  session: PlatformSession;
}

export interface PlatformLoginChallenge {
  mfa_required: true;
  mfa_token: string;
  expires_in: number;
}

export interface PlatformMfaEnrollmentChallenge {
  mfa_enroll_token: string;
  secret: string;
  otpauth_uri: string;
  expires_in: number;
}

export interface PlatformAuthResult extends PlatformTokenBundle {
  account: PlatformAccount;
  roles: PlatformRoleSummary[];
  permissions: string[];
}

export interface PlatformCurrentAccountDetails {
  account: PlatformAccount;
  roles: PlatformRoleSummary[];
  permissions: string[];
}

export interface BootstrapSuperadminResult {
  auth_id: string;
  email: string;
  onboarding_token: string;
  expires_at: string;
}
