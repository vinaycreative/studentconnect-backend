export type InstituteAuthStatus = 'pending' | 'active' | 'disabled';
export type InstituteIdentifierType = 'email' | 'phone';

export interface PublicInstituteAuthAccount {
  id: string;
  email: string | null;
  phone: string | null;
  email_verified_at: string | null;
  phone_verified_at: string | null;
  status: InstituteAuthStatus;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface InstituteAuthRecord extends PublicInstituteAuthAccount {
  password_hash: string;
}

export interface PublicInstituteAuthSession {
  id: string;
  auth_id: string;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
  last_used_at: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface InstituteAuthSessionRecord extends PublicInstituteAuthSession {
  refresh_token_hash: string;
}

export interface InstituteAuthSessionView extends PublicInstituteAuthSession {
  is_current: boolean;
}

export interface RequestMetadata {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface VerificationNotification {
  authId: string;
  identifierType: InstituteIdentifierType;
  identifier: string;
  token: string;
  expiresAt: string;
}

export interface VerificationNotifier {
  sendVerification(notification: VerificationNotification): Promise<void> | void;
}

export interface AuthTokenBundle {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  session: PublicInstituteAuthSession;
}

export interface LoginResult extends AuthTokenBundle {
  account: PublicInstituteAuthAccount;
}

export interface RegisterResult {
  account: PublicInstituteAuthAccount;
  verification_required: true;
}
