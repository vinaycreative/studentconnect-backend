import type { SupabaseClient } from '@supabase/supabase-js';
import { isEmployeeLoginId } from '../identity/identity-generators.js';

export interface UserRecord {
  id: string;
  full_name: string;
  email: string;
  normalized_email: string;
  email_verified_at: string | null;
  password_hash: string | null;
  status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
  is_super_admin: boolean;
  password_changed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface InstituteMembershipRecord {
  id: string;
  institute_id: string;
  user_id: string;
  branch_id: string | null;
  login_id: string | null;
  employee_sequence: number | null;
  role: string;
  status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'REMOVED' | string;
  invited_by: string | null;
  joined_at: string | null;
  created_at: string;
  updated_at: string;
  institute?: {
    id: string;
    name: string;
    institute_code: string;
    status: string;
  };
}

export interface SessionRecord {
  id: string;
  user_id: string;
  active_institute_id: string | null;
  session_token_hash: string;
  created_at: string;
  last_activity_at: string;
  expires_at: string;
  absolute_expires_at: string;
  revoked_at: string | null;
  user_agent: string | null;
  ip_address: string | null;
  user?: UserRecord;
  institute?: {
    id: string;
    name: string;
    institute_code: string;
    status: string;
  } | null;
}

export interface InvitationRecord {
  id: string;
  user_id: string;
  membership_id: string | null;
  invitation_type: 'INITIAL_ADMIN' | 'EMPLOYEE';
  token_hash: string;
  email: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
  created_by: string | null;
  created_at: string;
  user?: UserRecord;
  membership?: InstituteMembershipRecord;
}

export interface ResetTokenRecord {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface AuditLogInput {
  actorUserId?: string | null;
  targetUserId?: string | null;
  targetInstituteId?: string | null;
  action: string;
  result: 'SUCCESS' | 'FAILURE';
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

export function createAuthRepository(db: SupabaseClient) {
  return {
    async findUserByIdentifier(identifier: string): Promise<{
      user: UserRecord | null;
      preferredMembership: InstituteMembershipRecord | null;
    }> {
      const trimmed = identifier.trim();

      if (isEmployeeLoginId(trimmed)) {
        // Query membership by login_id
        const { data: memData, error: memError } = await db
          .from('institute_memberships')
          .select('*, institute:institutes(id, name, institute_code, status)')
          .eq('login_id', trimmed.toUpperCase())
          .maybeSingle();

        if (memError || !memData) {
          return { user: null, preferredMembership: null };
        }

        const membership = memData as unknown as InstituteMembershipRecord;
        const { data: userData, error: userError } = await db
          .from('users')
          .select('*')
          .eq('id', membership.user_id)
          .maybeSingle();

        if (userError || !userData) {
          return { user: null, preferredMembership: null };
        }

        return {
          user: userData as UserRecord,
          preferredMembership: membership,
        };
      }

      // Query user by normalized email
      const normalizedEmail = trimmed.toLowerCase();
      const { data: userData, error: userError } = await db
        .from('users')
        .select('*')
        .eq('normalized_email', normalizedEmail)
        .maybeSingle();

      if (userError || !userData) {
        return { user: null, preferredMembership: null };
      }

      return {
        user: userData as UserRecord,
        preferredMembership: null,
      };
    },

    async getUserById(id: string): Promise<UserRecord | null> {
      const { data, error } = await db
        .from('users')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as UserRecord) ?? null;
    },

    async getUserMemberships(userId: string): Promise<InstituteMembershipRecord[]> {
      const { data, error } = await db
        .from('institute_memberships')
        .select('*, institute:institutes(id, name, institute_code, status)')
        .eq('user_id', userId)
        .neq('status', 'REMOVED')
        .neq('status', 'removed');

      if (error) throw error;
      return (data ?? []) as unknown as InstituteMembershipRecord[];
    },

    async getMembership(instituteId: string, userId: string): Promise<InstituteMembershipRecord | null> {
      const { data, error } = await db
        .from('institute_memberships')
        .select('*, institute:institutes(id, name, institute_code, status)')
        .eq('institute_id', instituteId)
        .eq('user_id', userId)
        .maybeSingle();

      if (error) throw error;
      return (data as unknown as InstituteMembershipRecord) ?? null;
    },

    async getInstituteById(id: string) {
      const { data, error } = await db
        .from('institutes')
        .select('id, name, institute_code, status, suspended_at')
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return data;
    },

    async createSession(session: {
      userId: string;
      activeInstituteId: string | null;
      sessionTokenHash: string;
      expiresAt: Date;
      absoluteExpiresAt: Date;
      userAgent?: string | null;
      ipAddress?: string | null;
    }): Promise<SessionRecord> {
      const { data, error } = await db
        .from('auth_sessions')
        .insert({
          user_id: session.userId,
          active_institute_id: session.activeInstituteId,
          session_token_hash: session.sessionTokenHash,
          expires_at: session.expiresAt.toISOString(),
          absolute_expires_at: session.absoluteExpiresAt.toISOString(),
          user_agent: session.userAgent ?? null,
          ip_address: session.ipAddress ?? null,
        })
        .select('*')
        .single();

      if (error) throw error;
      return data as SessionRecord;
    },

    async findSessionByHash(tokenHash: string): Promise<SessionRecord | null> {
      const { data, error } = await db
        .from('auth_sessions')
        .select('*, user:users(*), institute:institutes(id, name, institute_code, status)')
        .eq('session_token_hash', tokenHash)
        .maybeSingle();

      if (error) throw error;
      return (data as unknown as SessionRecord) ?? null;
    },

    async updateSessionActivity(sessionId: string, newExpiresAt: Date): Promise<void> {
      const { error } = await db
        .from('auth_sessions')
        .update({
          last_activity_at: new Date().toISOString(),
          expires_at: newExpiresAt.toISOString(),
        })
        .eq('id', sessionId);

      if (error) throw error;
    },

    async updateSessionActiveInstitute(sessionId: string, instituteId: string): Promise<void> {
      const { error } = await db
        .from('auth_sessions')
        .update({
          active_institute_id: instituteId,
          last_activity_at: new Date().toISOString(),
        })
        .eq('id', sessionId);

      if (error) throw error;
    },

    async revokeSession(sessionId: string): Promise<void> {
      const { error } = await db
        .from('auth_sessions')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', sessionId);

      if (error) throw error;
    },

    async revokeAllUserSessions(userId: string): Promise<void> {
      const { error } = await db
        .from('auth_sessions')
        .update({ revoked_at: new Date().toISOString() })
        .eq('user_id', userId)
        .is('revoked_at', null);

      if (error) throw error;
    },

    async listUserSessions(userId: string): Promise<SessionRecord[]> {
      const { data, error } = await db
        .from('auth_sessions')
        .select('*')
        .eq('user_id', userId)
        .is('revoked_at', null)
        .gt('expires_at', new Date().toISOString())
        .order('last_activity_at', { ascending: false });

      if (error) throw error;
      return (data ?? []) as SessionRecord[];
    },

    async findInvitationByTokenHash(tokenHash: string): Promise<InvitationRecord | null> {
      const { data, error } = await db
        .from('auth_invitations')
        .select('*, user:users(*), membership:institute_memberships(*)')
        .eq('token_hash', tokenHash)
        .maybeSingle();

      if (error) throw error;
      return (data as unknown as InvitationRecord) ?? null;
    },

    async acceptInvitation(params: {
      invitationId: string;
      userId: string;
      membershipId: string | null;
      passwordHash?: string;
    }): Promise<void> {
      const now = new Date().toISOString();

      // Update user password and status
      const userUpdates: Record<string, unknown> = {
        status: 'ACTIVE',
        email_verified_at: now,
        updated_at: now,
      };
      if (params.passwordHash) {
        userUpdates.password_hash = params.passwordHash;
        userUpdates.password_changed_at = now;
      }
      const { error: userError } = await db
        .from('users')
        .update(userUpdates)
        .eq('id', params.userId);

      if (userError) throw userError;

      // Update membership status if present
      if (params.membershipId) {
        const { data: mem, error: memError } = await db
          .from('institute_memberships')
          .update({
            status: 'ACTIVE',
            joined_at: now,
            updated_at: now,
          })
          .eq('id', params.membershipId)
          .select('institute_id')
          .single();

        if (memError) throw memError;

        // If institute was PENDING_SETUP, activate it
        if (mem?.institute_id) {
          await db
            .from('institutes')
            .update({ status: 'ACTIVE', updated_at: now })
            .eq('id', mem.institute_id)
            .eq('status', 'PENDING_SETUP');
        }
      }

      // Mark this invitation as used
      const { error: invError } = await db
        .from('auth_invitations')
        .update({ used_at: now })
        .eq('id', params.invitationId);

      if (invError) throw invError;

      // Revoke any competing pending invitations for this user/membership
      if (params.membershipId) {
        await db
          .from('auth_invitations')
          .update({ revoked_at: now })
          .eq('membership_id', params.membershipId)
          .is('used_at', null)
          .is('revoked_at', null)
          .neq('id', params.invitationId);
      }
    },

    async createPasswordResetToken(params: {
      userId: string;
      tokenHash: string;
      expiresAt: Date;
    }): Promise<void> {
      // Invalidate existing reset tokens for user
      await db
        .from('password_reset_tokens')
        .update({ revoked_at: new Date().toISOString() })
        .eq('user_id', params.userId)
        .is('used_at', null)
        .is('revoked_at', null);

      const { error } = await db.from('password_reset_tokens').insert({
        user_id: params.userId,
        token_hash: params.tokenHash,
        expires_at: params.expiresAt.toISOString(),
      });

      if (error) throw error;
    },

    async findPasswordResetToken(tokenHash: string): Promise<ResetTokenRecord | null> {
      const { data, error } = await db
        .from('password_reset_tokens')
        .select('*')
        .eq('token_hash', tokenHash)
        .maybeSingle();

      if (error) throw error;
      return (data as ResetTokenRecord) ?? null;
    },

    async completePasswordReset(tokenId: string, userId: string, passwordHash: string): Promise<void> {
      const now = new Date().toISOString();

      const { error: userError } = await db
        .from('users')
        .update({
          password_hash: passwordHash,
          password_changed_at: now,
          updated_at: now,
        })
        .eq('id', userId);

      if (userError) throw userError;

      const { error: tokenError } = await db
        .from('password_reset_tokens')
        .update({ used_at: now })
        .eq('id', tokenId);

      if (tokenError) throw tokenError;

      // Invalidate all active sessions for this user upon password reset
      await db
        .from('auth_sessions')
        .update({ revoked_at: now })
        .eq('user_id', userId)
        .is('revoked_at', null);
    },

    async updateUserPassword(userId: string, passwordHash: string): Promise<void> {
      const now = new Date().toISOString();
      const { error } = await db
        .from('users')
        .update({
          password_hash: passwordHash,
          password_changed_at: now,
          updated_at: now,
        })
        .eq('id', userId);

      if (error) throw error;
    },

    async createAuditLog(log: AuditLogInput): Promise<void> {
      try {
        await db.from('auth_audit_logs').insert({
          actor_user_id: log.actorUserId ?? null,
          target_user_id: log.targetUserId ?? null,
          target_institute_id: log.targetInstituteId ?? null,
          action: log.action,
          result: log.result,
          metadata: log.metadata ?? {},
          ip_address: log.ipAddress ?? null,
          user_agent: log.userAgent ?? null,
          request_id: log.requestId ?? null,
        });
      } catch {
        // Audit log failures must not crash the primary flow, but are non-blocking
      }
    },

    async findDomainByHostname(hostname: string) {
      const { data, error } = await db
        .from('institute_domains')
        .select('*')
        .eq('hostname', hostname.toLowerCase())
        .eq('verification_status', 'verified')
        .maybeSingle();

      if (error) throw error;
      return data;
    },

    async getPermissionsForRole(roleName: string, instituteId?: string | null): Promise<string[]> {
      let query = db
        .from('roles')
        .select('id, name, permissions:role_permissions(permission:permissions(key))')
        .eq('name', roleName);

      if (instituteId) {
        query = query.or(`institute_id.eq.${instituteId},is_system.eq.true`);
      } else {
        query = query.eq('is_system', true);
      }

      const { data, error } = await query.maybeSingle();
      if (error || !data) return [];

      interface RolePermRow {
        permissions?: Array<{
          permission?: {
            key: string;
          };
        }>;
      }
      const roleData = data as unknown as RolePermRow;
      const keys = (roleData.permissions ?? [])
        .map((p) => p.permission?.key)
        .filter((k): k is string => Boolean(k));

      return keys;
    },
  };
}

export type AuthRepository = ReturnType<typeof createAuthRepository>;
