-- Migration: 20261123000000_foundation_multitenancy.sql
-- Description: Core schema, tables, RLS policies, and atomic onboarding RPC for StudentConnect multi-tenancy foundation.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =============================================================================
-- 1. Institutes Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS institutes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  custom_domain TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'inactive')),
  phone TEXT,
  email TEXT,
  address JSONB DEFAULT '{}'::jsonb,
  settings JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- 2. Branches Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  is_main BOOLEAN NOT NULL DEFAULT false,
  address JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_branches_institute_code UNIQUE (institute_id, code)
);

-- =============================================================================
-- 3. Academic Years Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS academic_years (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_current BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_academic_years_institute_name UNIQUE (institute_id, name)
);

-- =============================================================================
-- 4. User Profiles Table (Linked to Supabase auth.users)
-- =============================================================================
CREATE TABLE IF NOT EXISTS user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- 5. Institute Memberships (Multi-Tenant RBAC)
-- =============================================================================
CREATE TABLE IF NOT EXISTS institute_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  role TEXT NOT NULL CHECK (role IN ('institute_admin', 'branch_admin', 'teacher', 'staff', 'student')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'invited')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_memberships_institute_user UNIQUE (institute_id, user_id)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_institutes_slug ON institutes(slug);
CREATE INDEX IF NOT EXISTS idx_branches_institute_id ON branches(institute_id);
CREATE INDEX IF NOT EXISTS idx_academic_years_institute_id ON academic_years(institute_id);
CREATE INDEX IF NOT EXISTS idx_memberships_institute_id ON institute_memberships(institute_id);
CREATE INDEX IF NOT EXISTS idx_memberships_user_id ON institute_memberships(user_id);

-- =============================================================================
-- 6. RLS Helper Functions (SECURITY DEFINER to avoid policy recursion)
-- =============================================================================
CREATE OR REPLACE FUNCTION current_user_is_member(target_institute_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM institute_memberships
    WHERE institute_id = target_institute_id
      AND user_id = auth.uid()
      AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION current_user_is_admin(target_institute_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM institute_memberships
    WHERE institute_id = target_institute_id
      AND user_id = auth.uid()
      AND role = 'institute_admin'
      AND status = 'active'
  );
$$;

-- =============================================================================
-- 7. Atomic Onboarding RPC (Creates Institute, Main Branch, Academic Year & Admin Membership)
-- =============================================================================
CREATE OR REPLACE FUNCTION onboard_institute(
  p_name TEXT,
  p_slug TEXT,
  p_phone TEXT DEFAULT NULL,
  p_email TEXT DEFAULT NULL,
  p_address JSONB DEFAULT '{}'::jsonb,
  p_main_branch_name TEXT DEFAULT 'Main Branch'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_institute_id UUID;
  v_branch_id UUID;
  v_membership_id UUID;
  v_academic_year_id UUID;
  v_now TIMESTAMPTZ := now();
  v_start_year INT := EXTRACT(YEAR FROM v_now)::INT;
  v_end_year INT := v_start_year + 1;
  v_acad_name TEXT := v_start_year || '-' || v_end_year;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to onboard an institute';
  END IF;

  -- Verify slug availability
  IF EXISTS (SELECT 1 FROM institutes WHERE slug = lower(p_slug)) THEN
    RAISE EXCEPTION 'Institute slug already taken';
  END IF;

  -- 1. Create Institute
  INSERT INTO institutes (name, slug, phone, email, address, status)
  VALUES (p_name, lower(p_slug), p_phone, p_email, COALESCE(p_address, '{}'::jsonb), 'active')
  RETURNING id INTO v_institute_id;

  -- 2. Create Main Branch
  INSERT INTO branches (institute_id, name, code, is_main, address)
  VALUES (v_institute_id, COALESCE(p_main_branch_name, 'Main Branch'), 'MAIN', true, COALESCE(p_address, '{}'::jsonb))
  RETURNING id INTO v_branch_id;

  -- 3. Create Default Academic Year (e.g. 2026-2027)
  INSERT INTO academic_years (institute_id, name, start_date, end_date, is_current)
  VALUES (
    v_institute_id,
    v_acad_name,
    make_date(v_start_year, 4, 1),
    make_date(v_end_year, 3, 31),
    true
  )
  RETURNING id INTO v_academic_year_id;

  -- 4. Create Institute Admin Membership for the creator
  INSERT INTO institute_memberships (institute_id, user_id, branch_id, role, status)
  VALUES (v_institute_id, v_user_id, v_branch_id, 'institute_admin', 'active')
  RETURNING id INTO v_membership_id;

  RETURN jsonb_build_object(
    'institute_id', v_institute_id,
    'branch_id', v_branch_id,
    'academic_year_id', v_academic_year_id,
    'membership_id', v_membership_id
  );
END;
$$;

-- =============================================================================
-- 8. Row-Level Security (RLS) Activation & Policies
-- =============================================================================
ALTER TABLE institutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE academic_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE institute_memberships ENABLE ROW LEVEL SECURITY;

-- Institutes: members can read their institute; admins can update it
CREATE POLICY institutes_select_member ON institutes
  FOR SELECT USING (current_user_is_member(id));

CREATE POLICY institutes_update_admin ON institutes
  FOR UPDATE USING (current_user_is_admin(id))
  WITH CHECK (current_user_is_admin(id));

-- Branches: members can read branches; admins can manage branches
CREATE POLICY branches_select_member ON branches
  FOR SELECT USING (current_user_is_member(institute_id));

CREATE POLICY branches_insert_admin ON branches
  FOR INSERT WITH CHECK (current_user_is_admin(institute_id));

CREATE POLICY branches_update_admin ON branches
  FOR UPDATE USING (current_user_is_admin(institute_id))
  WITH CHECK (current_user_is_admin(institute_id));

CREATE POLICY branches_delete_admin ON branches
  FOR DELETE USING (current_user_is_admin(institute_id));

-- Academic Years: members can read; admins can manage
CREATE POLICY academic_years_select_member ON academic_years
  FOR SELECT USING (current_user_is_member(institute_id));

CREATE POLICY academic_years_insert_admin ON academic_years
  FOR INSERT WITH CHECK (current_user_is_admin(institute_id));

CREATE POLICY academic_years_update_admin ON academic_years
  FOR UPDATE USING (current_user_is_admin(institute_id))
  WITH CHECK (current_user_is_admin(institute_id));

CREATE POLICY academic_years_delete_admin ON academic_years
  FOR DELETE USING (current_user_is_admin(institute_id));

-- User Profiles: users can read and update their own profile; members can view institute peers
CREATE POLICY profiles_select_self ON user_profiles
  FOR SELECT USING (id = auth.uid());

CREATE POLICY profiles_update_self ON user_profiles
  FOR UPDATE USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

CREATE POLICY profiles_insert_self ON user_profiles
  FOR INSERT WITH CHECK (id = auth.uid());

-- Institute Memberships: members can read memberships in their institute; admins can manage
CREATE POLICY memberships_select_member ON institute_memberships
  FOR SELECT USING (current_user_is_member(institute_id));

CREATE POLICY memberships_insert_admin ON institute_memberships
  FOR INSERT WITH CHECK (current_user_is_admin(institute_id));

CREATE POLICY memberships_update_admin ON institute_memberships
  FOR UPDATE USING (current_user_is_admin(institute_id))
  WITH CHECK (current_user_is_admin(institute_id));

CREATE POLICY memberships_delete_admin ON institute_memberships
  FOR DELETE USING (current_user_is_admin(institute_id));
