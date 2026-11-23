import type { SupabaseClient } from '@supabase/supabase-js';

export type UserRole =
  | 'institute_admin'
  | 'branch_admin'
  | 'teacher'
  | 'staff'
  | 'student'
  | 'INSTITUTE_ADMIN'
  | 'BRANCH_MANAGER'
  | 'TEACHER'
  | 'ACCOUNTANT'
  | 'RECEPTIONIST'
  | 'STAFF'
  | string;

export interface AuthContext {
  userId: string;
  email: string | null;
  db: SupabaseClient;
  instituteId?: string;
  branchId?: string | null;
  role?: UserRole;
  membershipId?: string;
  sessionId?: string;
  loginId?: string;
  isSuperAdmin?: boolean;
  permissions?: string[];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export {};
