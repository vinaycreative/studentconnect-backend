-- Migration: 20261123000004_auth_institute_identity.sql
-- Description: Authentication & Institute Identity System for StudentConnect CRM
-- Adds cities registry, custom user identity, opaque sessions, invitations,
-- immutable institute and employee codes, counters, domains, audit logs, and atomic provisioning.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =============================================================================
-- 1. Cities Registry
-- =============================================================================
CREATE TABLE IF NOT EXISTS cities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  state_code TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT 'IND',
  code CHAR(3) UNIQUE NOT NULL,
  last_institute_sequence INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_cities_normalized_state UNIQUE (normalized_name, state_code, country_code)
);

CREATE INDEX IF NOT EXISTS idx_cities_code ON cities(code);
CREATE INDEX IF NOT EXISTS idx_cities_normalized_name ON cities(normalized_name);

-- Seed initial supported cities
INSERT INTO cities (name, normalized_name, state_code, country_code, code)
VALUES 
  ('Pune', 'pune', 'MH', 'IND', 'PUN'),
  ('Mumbai', 'mumbai', 'MH', 'IND', 'MUM'),
  ('Nashik', 'nashik', 'MH', 'IND', 'NAS'),
  ('Nagpur', 'nagpur', 'MH', 'IND', 'NAG'),
  ('Chhatrapati Sambhajinagar', 'chhatrapati sambhajinagar', 'MH', 'IND', 'CSN'),
  ('Delhi', 'delhi', 'DL', 'IND', 'DEL'),
  ('Bengaluru', 'bengaluru', 'KA', 'IND', 'BLR'),
  ('Hyderabad', 'hyderabad', 'TG', 'IND', 'HYD')
ON CONFLICT (code) DO NOTHING;

-- =============================================================================
-- 2. Enhance Institutes Table for CRM Identity
-- =============================================================================
ALTER TABLE institutes ADD COLUMN IF NOT EXISTS institute_code TEXT UNIQUE;
ALTER TABLE institutes ADD COLUMN IF NOT EXISTS institute_initials VARCHAR(4);
ALTER TABLE institutes ADD COLUMN IF NOT EXISTS city_id UUID REFERENCES cities(id);
ALTER TABLE institutes ADD COLUMN IF NOT EXISTS city_sequence INT;
ALTER TABLE institutes ADD COLUMN IF NOT EXISTS created_by UUID;
ALTER TABLE institutes ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_institutes_code ON institutes(institute_code);
CREATE INDEX IF NOT EXISTS idx_institutes_city_id ON institutes(city_id);

-- =============================================================================
-- 3. Users Table (Global CRM Identity)
-- =============================================================================
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  normalized_email TEXT UNIQUE NOT NULL,
  email_verified_at TIMESTAMPTZ,
  password_hash TEXT,
  status TEXT NOT NULL DEFAULT 'INVITED' CHECK (status IN ('INVITED', 'ACTIVE', 'SUSPENDED', 'DISABLED')),
  is_super_admin BOOLEAN NOT NULL DEFAULT false,
  password_changed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_users_normalized_email ON users(normalized_email);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

-- =============================================================================
-- 4. Institute Employee Counters
-- =============================================================================
CREATE TABLE IF NOT EXISTS institute_employee_counters (
  institute_id UUID PRIMARY KEY REFERENCES institutes(id) ON DELETE CASCADE,
  last_employee_sequence INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- 5. Enhance Institute Memberships for CRM
-- =============================================================================
ALTER TABLE institute_memberships ADD COLUMN IF NOT EXISTS login_id TEXT UNIQUE;
ALTER TABLE institute_memberships ADD COLUMN IF NOT EXISTS employee_sequence INT;
ALTER TABLE institute_memberships ADD COLUMN IF NOT EXISTS invited_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE institute_memberships ADD COLUMN IF NOT EXISTS joined_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_memberships_login_id ON institute_memberships(login_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_memberships_institute_employee_seq 
  ON institute_memberships(institute_id, employee_sequence)
  WHERE employee_sequence IS NOT NULL;

-- =============================================================================
-- 6. Roles and Granular Permissions
-- =============================================================================
CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID REFERENCES institutes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  is_system BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_system_roles_name ON roles(name) WHERE institute_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_roles_name ON roles(institute_id, name) WHERE institute_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT UNIQUE NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

-- Seed basic permissions
INSERT INTO permissions (key, description) VALUES
  ('staff.read', 'View institute staff members'),
  ('staff.create', 'Invite new staff members'),
  ('staff.update', 'Update staff member details'),
  ('staff.disable', 'Suspend or remove staff members'),
  ('roles.assign', 'Assign roles to staff members'),
  ('institute.read', 'View institute profile and settings'),
  ('institute.settings.update', 'Update institute settings and profile'),
  ('branch.read', 'View branches'),
  ('branch.create', 'Create new branches'),
  ('branch.update', 'Update branch details'),
  ('students.read', 'View students and admissions'),
  ('students.create', 'Register new students'),
  ('students.update', 'Update student records'),
  ('fees.read', 'View fee structures and payments'),
  ('fees.create', 'Collect fees and create fee structures'),
  ('fees.update', 'Update fee structures and records'),
  ('attendance.read', 'View attendance sessions and logs'),
  ('attendance.mark', 'Create attendance sessions and check in students')
ON CONFLICT (key) DO NOTHING;

-- Seed system roles
INSERT INTO roles (name, description, is_system, status) VALUES
  ('INSTITUTE_ADMIN', 'Institute Administrator with full management permissions', true, 'active'),
  ('BRANCH_MANAGER', 'Branch Administrator managing a specific campus', true, 'active'),
  ('TEACHER', 'Academic faculty managing classes and student performance', true, 'active'),
  ('ACCOUNTANT', 'Financial officer managing fees and transactions', true, 'active'),
  ('RECEPTIONIST', 'Front-desk staff handling admissions and inquiries', true, 'active'),
  ('STAFF', 'General institute operational staff', true, 'active')
ON CONFLICT DO NOTHING;

-- Assign all permissions to INSTITUTE_ADMIN
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.name = 'INSTITUTE_ADMIN' AND r.is_system = true
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 7. Auth Invitations Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS auth_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  membership_id UUID REFERENCES institute_memberships(id) ON DELETE CASCADE,
  invitation_type TEXT NOT NULL CHECK (invitation_type IN ('INITIAL_ADMIN', 'EMPLOYEE')),
  token_hash TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invitations_token_hash ON auth_invitations(token_hash);
CREATE INDEX IF NOT EXISTS idx_invitations_user_id ON auth_invitations(user_id);
CREATE INDEX IF NOT EXISTS idx_invitations_membership_id ON auth_invitations(membership_id);

-- =============================================================================
-- 8. Auth Sessions Table (Opaque Server-Side Sessions)
-- =============================================================================
CREATE TABLE IF NOT EXISTS auth_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_institute_id UUID REFERENCES institutes(id) ON DELETE CASCADE,
  session_token_hash TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  absolute_expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  user_agent TEXT,
  ip_address TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON auth_sessions(session_token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_active_institute ON auth_sessions(active_institute_id);

-- =============================================================================
-- 9. Institute Domains Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS institute_domains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  hostname TEXT UNIQUE NOT NULL,
  domain_type TEXT NOT NULL DEFAULT 'subdomain' CHECK (domain_type IN ('subdomain', 'custom')),
  verification_status TEXT NOT NULL DEFAULT 'verified' CHECK (verification_status IN ('pending', 'verified', 'failed')),
  verified_at TIMESTAMPTZ,
  enabled_at TIMESTAMPTZ,
  disabled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_institute_domains_hostname ON institute_domains(lower(hostname));
CREATE INDEX IF NOT EXISTS idx_institute_domains_institute ON institute_domains(institute_id);

-- =============================================================================
-- 10. Password Reset Tokens Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reset_tokens_hash ON password_reset_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_reset_tokens_user_id ON password_reset_tokens(user_id);

-- =============================================================================
-- 11. Security & Authentication Audit Logs
-- =============================================================================
CREATE TABLE IF NOT EXISTS auth_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  target_institute_id UUID REFERENCES institutes(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  result TEXT NOT NULL,
  metadata JSONB DEFAULT '{}'::jsonb,
  ip_address TEXT,
  user_agent TEXT,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON auth_audit_logs(actor_user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_institute ON auth_audit_logs(target_institute_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON auth_audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON auth_audit_logs(created_at);

-- =============================================================================
-- 12. Concurrency-Safe Atomic Sequences & Provisioning RPC Functions
-- =============================================================================

-- Atomically allocates the next city institute sequence and generates the immutable institute code
CREATE OR REPLACE FUNCTION allocate_city_institute_code(
  p_city_id UUID,
  p_initials TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_city_code CHAR(3);
  v_current_seq INT;
  v_next_seq INT;
  v_seq_str TEXT;
  v_code TEXT;
BEGIN
  -- Lock the city row for concurrency safety
  SELECT code, last_institute_sequence INTO v_city_code, v_current_seq
  FROM cities
  WHERE id = p_city_id
  FOR UPDATE;

  IF v_city_code IS NULL THEN
    RAISE EXCEPTION 'City not found for id %', p_city_id;
  END IF;

  v_next_seq := v_current_seq + 1;

  UPDATE cities
  SET last_institute_sequence = v_next_seq,
      updated_at = now()
  WHERE id = p_city_id;

  -- 3 digits min (001, 002... 999), expands to 1000 without truncation
  IF v_next_seq < 1000 THEN
    v_seq_str := LPAD(v_next_seq::text, 3, '0');
  ELSE
    v_seq_str := v_next_seq::text;
  END IF;

  v_code := upper(p_initials) || upper(v_city_code) || v_seq_str;

  RETURN jsonb_build_object(
    'sequence', v_next_seq,
    'code', v_code
  );
END;
$$;

-- Atomically allocates the next employee sequence for an institute and generates login ID
CREATE OR REPLACE FUNCTION allocate_employee_login_id(
  p_institute_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_institute_code TEXT;
  v_current_seq INT;
  v_next_seq INT;
  v_seq_str TEXT;
  v_login_id TEXT;
BEGIN
  -- Lock the employee counter row for update
  SELECT c.last_employee_sequence, i.institute_code 
  INTO v_current_seq, v_institute_code
  FROM institute_employee_counters c
  JOIN institutes i ON i.id = c.institute_id
  WHERE c.institute_id = p_institute_id
  FOR UPDATE;

  IF v_institute_code IS NULL THEN
    RAISE EXCEPTION 'Institute or counter not found for id %', p_institute_id;
  END IF;

  v_next_seq := v_current_seq + 1;

  UPDATE institute_employee_counters
  SET last_employee_sequence = v_next_seq,
      updated_at = now()
  WHERE institute_id = p_institute_id;

  IF v_next_seq < 1000 THEN
    v_seq_str := LPAD(v_next_seq::text, 3, '0');
  ELSE
    v_seq_str := v_next_seq::text;
  END IF;

  v_login_id := upper(v_institute_code) || 'E' || v_seq_str;

  RETURN jsonb_build_object(
    'sequence', v_next_seq,
    'login_id', v_login_id
  );
END;
$$;
