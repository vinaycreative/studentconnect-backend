import type { SupabaseClient } from '@supabase/supabase-js';

export type UserRole = 'institute_admin' | 'branch_admin' | 'teacher' | 'staff' | 'student';

export interface AuthContext {
  userId: string;
  email: string | null;
  db: SupabaseClient;
  instituteId?: string;
  branchId?: string | null;
  role?: UserRole;
  membershipId?: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export {};
