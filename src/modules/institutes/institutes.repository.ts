import type { SupabaseClient } from '@supabase/supabase-js';
import type { CreateBranchInput, OnboardInstituteInput, UpdateInstituteInput } from './institutes.schema.js';

export interface InstituteRecord {
  id: string;
  name: string;
  slug: string;
  custom_domain: string | null;
  status: string;
  phone: string | null;
  email: string | null;
  address: Record<string, unknown>;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface BranchRecord {
  id: string;
  institute_id: string;
  name: string;
  code: string;
  is_main: boolean;
  address: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface OnboardResult {
  institute_id: string;
  branch_id: string;
  academic_year_id: string;
  membership_id: string;
}

export function createInstitutesRepository(db: SupabaseClient) {
  return {
    async onboard(input: OnboardInstituteInput): Promise<OnboardResult> {
      const { data, error } = await db.rpc('onboard_institute', {
        p_name: input.name,
        p_slug: input.slug,
        p_phone: input.phone ?? null,
        p_email: input.email ?? null,
        p_address: input.address ?? {},
        p_main_branch_name: input.mainBranchName ?? 'Main Branch',
      });

      if (error) {
        throw error;
      }

      return data as OnboardResult;
    },

    async getById(id: string): Promise<InstituteRecord | null> {
      const { data, error } = await db
        .from('institutes')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as InstituteRecord) ?? null;
    },

    async update(id: string, input: UpdateInstituteInput): Promise<InstituteRecord> {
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
        .select('*')
        .single();

      if (error) throw error;
      return data as InstituteRecord;
    },

    async listBranches(instituteId: string): Promise<BranchRecord[]> {
      const { data, error } = await db
        .from('branches')
        .select('*')
        .eq('institute_id', instituteId)
        .order('is_main', { ascending: false })
        .order('name', { ascending: true });

      if (error) throw error;
      return (data ?? []) as BranchRecord[];
    },

    async createBranch(instituteId: string, input: CreateBranchInput): Promise<BranchRecord> {
      const { data, error } = await db
        .from('branches')
        .insert({
          institute_id: instituteId,
          name: input.name,
          code: input.code,
          is_main: false,
          address: input.address ?? {},
        })
        .select('*')
        .single();

      if (error) throw error;
      return data as BranchRecord;
    },
  };
}

export type InstitutesRepository = ReturnType<typeof createInstitutesRepository>;
