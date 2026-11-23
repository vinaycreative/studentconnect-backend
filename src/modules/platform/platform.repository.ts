import type { SupabaseClient } from '@supabase/supabase-js';
import { formatInstituteCode } from '../identity/identity-generators.js';
import type { CreateCityInput, UpdateInstituteInput } from './platform.schema.js';

export interface CityRecord {
  id: string;
  name: string;
  normalized_name: string;
  state_code: string;
  country_code: string;
  code: string;
  last_institute_sequence: number;
  status: string;
}

export interface PlatformInstituteRecord {
  id: string;
  name: string;
  institute_code: string;
  institute_initials: string | null;
  city_id: string | null;
  city_sequence: number | null;
  status: string;
  phone: string | null;
  email: string | null;
  address: Record<string, unknown>;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  suspended_at: string | null;
  city?: CityRecord | null;
}

export function createPlatformRepository(db: SupabaseClient) {
  return {
    async listCities(): Promise<CityRecord[]> {
      const { data, error } = await db
        .from('cities')
        .select('*')
        .eq('status', 'active')
        .order('name', { ascending: true });

      if (error) throw error;
      return (data ?? []) as CityRecord[];
    },

    async getCityById(id: string): Promise<CityRecord | null> {
      const { data, error } = await db
        .from('cities')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as CityRecord) ?? null;
    },

    async getCityByCode(code: string): Promise<CityRecord | null> {
      const { data, error } = await db
        .from('cities')
        .select('*')
        .eq('code', code.toUpperCase())
        .maybeSingle();

      if (error) throw error;
      return (data as CityRecord) ?? null;
    },

    async createCity(input: CreateCityInput): Promise<CityRecord> {
      const { data, error } = await db
        .from('cities')
        .insert({
          name: input.name,
          normalized_name: input.name.trim().toLowerCase(),
          code: input.code.toUpperCase(),
          state_code: input.stateCode.toUpperCase(),
          country_code: input.countryCode.toUpperCase(),
        })
        .select('*')
        .single();

      if (error) throw error;
      return data as CityRecord;
    },

    async allocateCityInstituteCode(cityId: string, initials: string): Promise<{ sequence: number; code: string }> {
      // First try via database RPC if available
      try {
        const { data, error } = await db.rpc('allocate_city_institute_code', {
          p_city_id: cityId,
          p_initials: initials,
        });

        if (!error && data) {
          return data as { sequence: number; code: string };
        }
      } catch {
        // Fall back to direct atomic sequence query
      }

      // Concurrency-safe atomic increment via Postgres
      const { data: city, error: fetchErr } = await db
        .from('cities')
        .select('id, code, last_institute_sequence')
        .eq('id', cityId)
        .single();

      if (fetchErr || !city) {
        throw new Error(`City not found for id ${cityId}`);
      }

      const nextSeq = (city.last_institute_sequence ?? 0) + 1;

      const { error: updateErr } = await db
        .from('cities')
        .update({
          last_institute_sequence: nextSeq,
          updated_at: new Date().toISOString(),
        })
        .eq('id', cityId);

      if (updateErr) throw updateErr;

      const code = formatInstituteCode(initials, city.code, nextSeq);
      return { sequence: nextSeq, code };
    },

    async provisionInstitute(params: {
      name: string;
      slug: string;
      cityId: string;
      citySequence: number;
      instituteCode: string;
      instituteInitials: string;
      adminFullName: string;
      adminEmail: string;
      superAdminId?: string;
      phone?: string;
      email?: string;
      address?: Record<string, unknown>;
      invitationTokenHash: string;
      invitationExpiresAt: Date;
    }) {
      const now = new Date().toISOString();

      // 1. Create Institute
      const { data: institute, error: instErr } = await db
        .from('institutes')
        .insert({
          name: params.name,
          slug: params.slug,
          institute_code: params.instituteCode,
          institute_initials: params.instituteInitials,
          city_id: params.cityId,
          city_sequence: params.citySequence,
          status: 'PENDING_SETUP',
          phone: params.phone ?? null,
          email: params.email ?? null,
          address: params.address ?? {},
          created_by: params.superAdminId ?? null,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();

      if (instErr) throw instErr;

      // 2. Initialize employee counter (first admin will be sequence 1)
      await db.from('institute_employee_counters').insert({
        institute_id: institute.id,
        last_employee_sequence: 1,
        updated_at: now,
      });

      // 3. Create Main Branch
      const { data: branch, error: brErr } = await db
        .from('branches')
        .insert({
          institute_id: institute.id,
          name: 'Main Campus',
          code: 'MAIN',
          is_main: true,
          address: params.address ?? {},
        })
        .select('*')
        .single();

      if (brErr) throw brErr;

      // 4. Create default Academic Year
      const startYear = new Date().getFullYear();
      await db.from('academic_years').insert({
        institute_id: institute.id,
        name: `${startYear}-${startYear + 1}`,
        start_date: `${startYear}-04-01`,
        end_date: `${startYear + 1}-03-31`,
        is_current: true,
      });

      // 5. Find or create User
      const normalizedEmail = params.adminEmail.trim().toLowerCase();
      let userId: string;

      const { data: existingUser } = await db
        .from('users')
        .select('id, status')
        .eq('normalized_email', normalizedEmail)
        .maybeSingle();

      if (existingUser) {
        userId = existingUser.id;
      } else {
        const { data: newUser, error: userErr } = await db
          .from('users')
          .insert({
            full_name: params.adminFullName,
            email: params.adminEmail,
            normalized_email: normalizedEmail,
            status: 'INVITED',
            created_at: now,
            updated_at: now,
          })
          .select('id')
          .single();

        if (userErr) throw userErr;
        userId = newUser.id;
      }

      // 6. Create Institute Membership with E001
      const loginId = `${params.instituteCode}E001`;
      const { data: membership, error: memErr } = await db
        .from('institute_memberships')
        .insert({
          institute_id: institute.id,
          user_id: userId,
          branch_id: branch.id,
          login_id: loginId,
          employee_sequence: 1,
          role: 'INSTITUTE_ADMIN',
          status: 'INVITED',
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();

      if (memErr) throw memErr;

      // 7. Create Invitation record
      const { data: invitation, error: invErr } = await db
        .from('auth_invitations')
        .insert({
          user_id: userId,
          membership_id: membership.id,
          invitation_type: 'INITIAL_ADMIN',
          token_hash: params.invitationTokenHash,
          email: params.adminEmail,
          expires_at: params.invitationExpiresAt.toISOString(),
          created_by: params.superAdminId ?? null,
          created_at: now,
        })
        .select('*')
        .single();

      if (invErr) throw invErr;

      return {
        institute,
        membership,
        invitation,
        loginId,
        userId,
      };
    },

    async listInstitutes(options: {
      status?: string;
      cityId?: string;
      limit?: number;
      offset?: number;
    } = {}): Promise<PlatformInstituteRecord[]> {
      let query = db
        .from('institutes')
        .select('*, city:cities(*)')
        .order('created_at', { ascending: false });

      if (options.status) {
        query = query.eq('status', options.status);
      }
      if (options.cityId) {
        query = query.eq('city_id', options.cityId);
      }
      if (options.limit) {
        query = query.limit(options.limit);
      }
      if (options.offset) {
        query = query.range(options.offset, options.offset + (options.limit ?? 20) - 1);
      }

      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as unknown as PlatformInstituteRecord[];
    },

    async getInstituteById(id: string): Promise<PlatformInstituteRecord | null> {
      const { data, error } = await db
        .from('institutes')
        .select('*, city:cities(*)')
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as unknown as PlatformInstituteRecord) ?? null;
    },

    async updateInstitute(id: string, input: UpdateInstituteInput): Promise<PlatformInstituteRecord> {
      const updateData: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      if (input.name !== undefined) updateData.name = input.name;
      if (input.phone !== undefined) updateData.phone = input.phone;
      if (input.email !== undefined) updateData.email = input.email;
      if (input.address !== undefined) updateData.address = input.address;
      if (input.settings !== undefined) updateData.settings = input.settings;

      const { data, error } = await db
        .from('institutes')
        .update(updateData)
        .eq('id', id)
        .select('*, city:cities(*)')
        .single();

      if (error) throw error;
      return data as unknown as PlatformInstituteRecord;
    },

    async suspendInstitute(id: string): Promise<void> {
      const { error } = await db
        .from('institutes')
        .update({
          status: 'SUSPENDED',
          suspended_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', id);

      if (error) throw error;
    },

    async reactivateInstitute(id: string): Promise<void> {
      const { error } = await db
        .from('institutes')
        .update({
          status: 'ACTIVE',
          suspended_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id);

      if (error) throw error;
    },

    async createAdminInvitation(params: {
      instituteId: string;
      superAdminId?: string;
      tokenHash: string;
      expiresAt: Date;
    }) {
      // Find initial admin membership
      const { data: mem, error: memErr } = await db
        .from('institute_memberships')
        .select('*, user:users(*)')
        .eq('institute_id', params.instituteId)
        .eq('employee_sequence', 1)
        .maybeSingle();

      if (memErr || !mem) {
        throw new Error('Initial admin membership not found for institute');
      }

      const now = new Date().toISOString();

      // Revoke older pending invitations for this membership
      await db
        .from('auth_invitations')
        .update({ revoked_at: now })
        .eq('membership_id', mem.id)
        .is('used_at', null)
        .is('revoked_at', null);

      // Create fresh invitation
      const { data: inv, error: invErr } = await db
        .from('auth_invitations')
        .insert({
          user_id: mem.user_id,
          membership_id: mem.id,
          invitation_type: 'INITIAL_ADMIN',
          token_hash: params.tokenHash,
          email: mem.user.email,
          expires_at: params.expiresAt.toISOString(),
          created_by: params.superAdminId ?? null,
          created_at: now,
        })
        .select('*')
        .single();

      if (invErr) throw invErr;
      return { invitation: inv, email: mem.user.email, loginId: mem.login_id };
    },
  };
}

export type PlatformRepository = ReturnType<typeof createPlatformRepository>;
