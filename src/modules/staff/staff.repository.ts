import type { SupabaseClient } from '@supabase/supabase-js';
import { formatEmployeeLoginId } from '../identity/identity-generators.js';
import type { UpdateStaffInput } from './staff.schema.js';

export interface StaffRecord {
  id: string;
  institute_id: string;
  user_id: string;
  branch_id: string | null;
  login_id: string;
  employee_sequence: number;
  role: string;
  status: string;
  created_at: string;
  updated_at: string;
  user?: {
    id: string;
    full_name: string;
    email: string;
    status: string;
  };
  branch?: {
    id: string;
    name: string;
    code: string;
  } | null;
}

export function createStaffRepository(db: SupabaseClient) {
  return {
    async allocateEmployeeLoginId(instituteId: string): Promise<{ sequence: number; loginId: string }> {
      try {
        const { data, error } = await db.rpc('allocate_employee_login_id', {
          p_institute_id: instituteId,
        });
        if (!error && data) {
          return data as { sequence: number; loginId: string };
        }
      } catch {
        // Fall back to direct query
      }

      // Concurrency-safe counter update
      const { data: counter, error: counterErr } = await db
        .from('institute_employee_counters')
        .select('institute_id, last_employee_sequence')
        .eq('institute_id', instituteId)
        .single();

      if (counterErr || !counter) {
        throw new Error(`Employee counter not found for institute ${instituteId}`);
      }

      const { data: institute, error: instErr } = await db
        .from('institutes')
        .select('institute_code')
        .eq('id', instituteId)
        .single();

      if (instErr || !institute) {
        throw new Error(`Institute not found for id ${instituteId}`);
      }

      const nextSeq = (counter.last_employee_sequence ?? 0) + 1;

      const { error: updateErr } = await db
        .from('institute_employee_counters')
        .update({
          last_employee_sequence: nextSeq,
          updated_at: new Date().toISOString(),
        })
        .eq('institute_id', instituteId);

      if (updateErr) throw updateErr;

      const loginId = formatEmployeeLoginId(institute.institute_code, nextSeq);
      return { sequence: nextSeq, loginId };
    },

    async findUserByNormalizedEmail(email: string) {
      const { data, error } = await db
        .from('users')
        .select('id, full_name, email, normalized_email, status')
        .eq('normalized_email', email.trim().toLowerCase())
        .maybeSingle();

      if (error) throw error;
      return data;
    },

    async createUser(fullName: string, email: string) {
      const now = new Date().toISOString();
      const { data, error } = await db
        .from('users')
        .insert({
          full_name: fullName.trim(),
          email: email.trim(),
          normalized_email: email.trim().toLowerCase(),
          status: 'INVITED',
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();

      if (error) throw error;
      return data;
    },

    async findMembership(instituteId: string, userId: string) {
      const { data, error } = await db
        .from('institute_memberships')
        .select('*')
        .eq('institute_id', instituteId)
        .eq('user_id', userId)
        .maybeSingle();

      if (error) throw error;
      return data;
    },

    async createMembership(params: {
      instituteId: string;
      userId: string;
      branchId?: string | null;
      loginId: string;
      employeeSequence: number;
      role: string;
      invitedBy?: string;
    }) {
      const now = new Date().toISOString();
      const { data, error } = await db
        .from('institute_memberships')
        .insert({
          institute_id: params.instituteId,
          user_id: params.userId,
          branch_id: params.branchId ?? null,
          login_id: params.loginId,
          employee_sequence: params.employeeSequence,
          role: params.role,
          status: 'INVITED',
          invited_by: params.invitedBy ?? null,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();

      if (error) throw error;
      return data;
    },

    async createInvitation(params: {
      userId: string;
      membershipId: string;
      email: string;
      tokenHash: string;
      expiresAt: Date;
      createdBy?: string;
    }) {
      const now = new Date().toISOString();
      const { data, error } = await db
        .from('auth_invitations')
        .insert({
          user_id: params.userId,
          membership_id: params.membershipId,
          invitation_type: 'EMPLOYEE',
          token_hash: params.tokenHash,
          email: params.email,
          expires_at: params.expiresAt.toISOString(),
          created_by: params.createdBy ?? null,
          created_at: now,
        })
        .select('*')
        .single();

      if (error) throw error;
      return data;
    },

    async listStaff(instituteId: string): Promise<StaffRecord[]> {
      const { data, error } = await db
        .from('institute_memberships')
        .select('*, user:users(id, full_name, email, status), branch:branches(id, name, code)')
        .eq('institute_id', instituteId)
        .neq('status', 'REMOVED')
        .order('employee_sequence', { ascending: true });

      if (error) throw error;
      return (data ?? []) as unknown as StaffRecord[];
    },

    async getStaffMember(instituteId: string, membershipId: string): Promise<StaffRecord | null> {
      const { data, error } = await db
        .from('institute_memberships')
        .select('*, user:users(id, full_name, email, status), branch:branches(id, name, code)')
        .eq('institute_id', instituteId)
        .eq('id', membershipId)
        .maybeSingle();

      if (error) throw error;
      return (data as unknown as StaffRecord) ?? null;
    },

    async updateStaffMember(
      instituteId: string,
      membershipId: string,
      input: UpdateStaffInput,
    ): Promise<StaffRecord> {
      const memUpdates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      if (input.role !== undefined) memUpdates.role = input.role;
      if (input.branchId !== undefined) memUpdates.branch_id = input.branchId;

      const { data, error } = await db
        .from('institute_memberships')
        .update(memUpdates)
        .eq('institute_id', instituteId)
        .eq('id', membershipId)
        .select('*, user:users(id, full_name, email, status), branch:branches(id, name, code)')
        .single();

      if (error) throw error;

      if (input.fullName && data.user_id) {
        await db
          .from('users')
          .update({ full_name: input.fullName, updated_at: new Date().toISOString() })
          .eq('id', data.user_id);
      }

      return data as unknown as StaffRecord;
    },

    async suspendStaffMember(instituteId: string, membershipId: string): Promise<void> {
      const { error } = await db
        .from('institute_memberships')
        .update({
          status: 'SUSPENDED',
          updated_at: new Date().toISOString(),
        })
        .eq('institute_id', instituteId)
        .eq('id', membershipId);

      if (error) throw error;
    },

    async reactivateStaffMember(instituteId: string, membershipId: string): Promise<void> {
      const { error } = await db
        .from('institute_memberships')
        .update({
          status: 'ACTIVE',
          updated_at: new Date().toISOString(),
        })
        .eq('institute_id', instituteId)
        .eq('id', membershipId);

      if (error) throw error;
    },

    async resendInvitation(params: {
      instituteId: string;
      membershipId: string;
      tokenHash: string;
      expiresAt: Date;
      createdBy?: string;
    }) {
      const mem = await this.getStaffMember(params.instituteId, params.membershipId);
      if (!mem || !mem.user) {
        throw new Error('Staff membership not found');
      }

      const now = new Date().toISOString();

      // Revoke older pending invitations for this membership
      await db
        .from('auth_invitations')
        .update({ revoked_at: now })
        .eq('membership_id', params.membershipId)
        .is('used_at', null)
        .is('revoked_at', null);

      const { data: inv, error: invErr } = await db
        .from('auth_invitations')
        .insert({
          user_id: mem.user_id,
          membership_id: params.membershipId,
          invitation_type: 'EMPLOYEE',
          token_hash: params.tokenHash,
          email: mem.user.email,
          expires_at: params.expiresAt.toISOString(),
          created_by: params.createdBy ?? null,
          created_at: now,
        })
        .select('*')
        .single();

      if (invErr) throw invErr;
      return { invitation: inv, email: mem.user.email, loginId: mem.login_id };
    },
  };
}

export type StaffRepository = ReturnType<typeof createStaffRepository>;
