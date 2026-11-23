-- Migration: 20261123000003_attendance_management.sql
-- Description: Schema, tables, constraints, indexes, and RLS policies for Attendance Sessions and Attendance Records.

-- =============================================================================
-- 1. Attendance Sessions Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS attendance_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  session_date DATE NOT NULL DEFAULT CURRENT_DATE,
  title TEXT NOT NULL,
  qr_code_token TEXT UNIQUE,
  qr_expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_batch_date_title UNIQUE (institute_id, batch_id, session_date, title)
);

-- =============================================================================
-- 2. Attendance Records Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'late', 'excused')),
  check_in_time TIMESTAMPTZ DEFAULT now(),
  method TEXT NOT NULL DEFAULT 'qr_scan' CHECK (method IN ('qr_scan', 'manual', 'rfid', 'biometric')),
  remarks TEXT,
  marked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_session_student_attendance UNIQUE (institute_id, session_id, student_id)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_attendance_sessions_institute ON attendance_sessions(institute_id);
CREATE INDEX IF NOT EXISTS idx_attendance_sessions_batch ON attendance_sessions(batch_id);
CREATE INDEX IF NOT EXISTS idx_attendance_sessions_date ON attendance_sessions(session_date);
CREATE INDEX IF NOT EXISTS idx_attendance_sessions_qr ON attendance_sessions(qr_code_token);
CREATE INDEX IF NOT EXISTS idx_attendance_records_institute ON attendance_records(institute_id);
CREATE INDEX IF NOT EXISTS idx_attendance_records_session ON attendance_records(session_id);
CREATE INDEX IF NOT EXISTS idx_attendance_records_student ON attendance_records(student_id);
CREATE INDEX IF NOT EXISTS idx_attendance_records_batch ON attendance_records(batch_id);

-- =============================================================================
-- 3. Helper Function: Attendance Marking Permission Check
-- =============================================================================
CREATE OR REPLACE FUNCTION current_user_can_mark_attendance(target_institute_id UUID)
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
      AND role IN ('institute_admin', 'branch_admin', 'staff', 'teacher')
      AND status = 'active'
  );
$$;

-- =============================================================================
-- 4. Row-Level Security (RLS) Activation & Policies
-- =============================================================================
ALTER TABLE attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_records ENABLE ROW LEVEL SECURITY;

-- Attendance Sessions: members can read; teachers/staff/admins can manage
CREATE POLICY sessions_select_member ON attendance_sessions
  FOR SELECT USING (current_user_is_member(institute_id));

CREATE POLICY sessions_insert_staff ON attendance_sessions
  FOR INSERT WITH CHECK (current_user_can_mark_attendance(institute_id));

CREATE POLICY sessions_update_staff ON attendance_sessions
  FOR UPDATE USING (current_user_can_mark_attendance(institute_id))
  WITH CHECK (current_user_can_mark_attendance(institute_id));

CREATE POLICY sessions_delete_admin ON attendance_sessions
  FOR DELETE USING (current_user_is_admin(institute_id));

-- Attendance Records: authorized teachers/staff read/write all; students view their own
CREATE POLICY records_select_authorized ON attendance_records
  FOR SELECT USING (
    current_user_can_mark_attendance(institute_id)
    OR (
      current_user_is_member(institute_id)
      AND EXISTS (
        SELECT 1 FROM students s
        WHERE s.id = attendance_records.student_id
          AND s.user_id = auth.uid()
      )
    )
  );

CREATE POLICY records_insert_staff ON attendance_records
  FOR INSERT WITH CHECK (current_user_can_mark_attendance(institute_id));

CREATE POLICY records_update_staff ON attendance_records
  FOR UPDATE USING (current_user_can_mark_attendance(institute_id))
  WITH CHECK (current_user_can_mark_attendance(institute_id));

CREATE POLICY records_delete_admin ON attendance_records
  FOR DELETE USING (current_user_is_admin(institute_id));
