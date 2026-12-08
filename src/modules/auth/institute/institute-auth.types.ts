export type AuthStatus = 'pending' | 'active' | 'disabled';
export type IdentifierType = 'email' | 'phone';
export type ActivationStatus = 'pending_activation' | 'expired' | 'already_activated' | 'invalid';
export type PasswordResetStatus = 'pending_reset' | 'expired' | 'already_used' | 'invalid';

export interface AuthAccount {
  id: string;
  email: string | null;
  phone: string | null;
  email_verified_at: string | null;
  phone_verified_at: string | null;
  status: AuthStatus;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthAccountWithSecret extends AuthAccount {
  password_hash: string | null;
}

export interface ActivationRecord {
  id: string;
  email: string | null;
  status: AuthStatus;
  email_verified_at: string | null;
  activation_token_expires_at: string | null;
  activation_sent_at: string | null;
  activation_token_state: 'pending' | 'consumed';
}

export interface ActivationNotice {
  authId: string;
  email: string;
  token: string;
  activationUrl: string;
  expiresAt: string;
  recipientName?: string;
  instituteName?: string;
}

export type SendActivationFn = (notice: ActivationNotice) => Promise<void> | void;

export interface AuthSession {
  id: string;
  auth_id: string;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
  last_used_at: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface AuthSessionWithHash extends AuthSession {
  refresh_token_hash: string;
}

export interface SessionView extends AuthSession {
  is_current: boolean;
}

export interface ClientMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface VerifyNotice {
  authId: string;
  type: IdentifierType;
  identifier: string;
  token: string;
  expiresAt: string;
}

export type SendVerifyFn = (notice: VerifyNotice) => Promise<void> | void;

export interface PasswordResetNotice {
  authId: string;
  email: string;
  resetUrl: string;
  expiresAt: string;
}

export type SendPasswordResetFn = (notice: PasswordResetNotice) => Promise<void> | void;

export interface TokenBundle {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  session: AuthSession;
}

export interface TrialActivationSummary {
  activated: boolean;
  claim_id: string;
  subscription_id: string;
  claimed_at: string;
  trial_ends_at: string;
}

export interface LoginResult extends TokenBundle {
  account: AuthAccount;
}

export interface SwitchWorkspaceResult {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  institute_id: string;
  membership: {
    id: string;
    branch_access_type: 'all' | 'selected';
    is_owner: boolean;
  };
}
