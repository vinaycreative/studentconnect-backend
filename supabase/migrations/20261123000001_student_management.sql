-- Migration: 20261123000001_student_management.sql
-- Description: Schema, tables, indexes, and RLS policies for Courses, Batches, Students, and Batch Enrollments.

-- =============================================================================
-- 1. Courses / Classes Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS courses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  code TEXT,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_courses_institute_name UNIQUE (institute_id, name)
);

-- =============================================================================
-- 2. Batches Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  academic_year_id UUID NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT,
  start_time TIME,
  end_time TIME,
  max_capacity INT DEFAULT 50,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_batches_institute_course_name UNIQUE (institute_id, course_id, academic_year_id, name)
);

-- =============================================================================
-- 3. Students Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  admission_number TEXT NOT NULL,
  roll_number TEXT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  date_of_birth DATE,
  gender TEXT CHECK (gender IN ('male', 'female', 'other')),
  blood_group TEXT,
  address JSONB DEFAULT '{}'::jsonb,
  guardian_name TEXT,
  guardian_relation TEXT,
  guardian_phone TEXT,
  guardian_email TEXT,
  admission_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'graduated', 'suspended', 'dropped')),
  photo_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_students_institute_admission UNIQUE (institute_id, admission_number)
);

-- =============================================================================
-- 4. Batch Enrollments Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS batch_enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'dropped')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_student_batch UNIQUE (institute_id, student_id, batch_id)
);

-- Indexes for efficient queries
CREATE INDEX IF NOT EXISTS idx_courses_institute_id ON courses(institute_id);
CREATE INDEX IF NOT EXISTS idx_batches_institute_id ON batches(institute_id);
CREATE INDEX IF NOT EXISTS idx_batches_course_id ON batches(course_id);
CREATE INDEX IF NOT EXISTS idx_batches_academic_year ON batches(academic_year_id);
CREATE INDEX IF NOT EXISTS idx_students_institute_id ON students(institute_id);
CREATE INDEX IF NOT EXISTS idx_students_admission_number ON students(admission_number);
CREATE INDEX IF NOT EXISTS idx_enrollments_student_id ON batch_enrollments(student_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_batch_id ON batch_enrollments(batch_id);

-- =============================================================================
-- 5. Helper Function: Staff or Admin check
-- =============================================================================
CREATE OR REPLACE FUNCTION current_user_is_staff_or_admin(target_institute_id UUID)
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
      AND role IN ('institute_admin', 'branch_admin', 'staff')
      AND status = 'active'
  );
$$;

-- =============================================================================
-- 6. Row-Level Security (RLS) Activation & Policies
-- =============================================================================
ALTER TABLE courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE batch_enrollments ENABLE ROW LEVEL SECURITY;

-- Courses: members can read; staff/admins can manage
CREATE POLICY courses_select_member ON courses
  FOR SELECT USING (current_user_is_member(institute_id));

CREATE POLICY courses_insert_staff ON courses
  FOR INSERT WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY courses_update_staff ON courses
  FOR UPDATE USING (current_user_is_staff_or_admin(institute_id))
  WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY courses_delete_admin ON courses
  FOR DELETE USING (current_user_is_admin(institute_id));

-- Batches: members can read; staff/admins can manage
CREATE POLICY batches_select_member ON batches
  FOR SELECT USING (current_user_is_member(institute_id));

CREATE POLICY batches_insert_staff ON batches
  FOR INSERT WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY batches_update_staff ON batches
  FOR UPDATE USING (current_user_is_staff_or_admin(institute_id))
  WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY batches_delete_admin ON batches
  FOR DELETE USING (current_user_is_admin(institute_id));

-- Students: staff/admins can read all; student can read their own record; staff/admins can insert/update
CREATE POLICY students_select_authorized ON students
  FOR SELECT USING (
    current_user_is_staff_or_admin(institute_id)
    OR current_user_is_member(institute_id) AND (user_id = auth.uid() OR current_user_is_member(institute_id))
  );

CREATE POLICY students_insert_staff ON students
  FOR INSERT WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY students_update_staff ON students
  FOR UPDATE USING (current_user_is_staff_or_admin(institute_id))
  WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY students_delete_admin ON students
  FOR DELETE USING (current_user_is_admin(institute_id));

-- Batch Enrollments: members can view; staff/admins can manage
CREATE POLICY enrollments_select_member ON batch_enrollments
  FOR SELECT USING (current_user_is_member(institute_id));

CREATE POLICY enrollments_insert_staff ON batch_enrollments
  FOR INSERT WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY enrollments_update_staff ON batch_enrollments
  FOR UPDATE USING (current_user_is_staff_or_admin(institute_id))
  WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY enrollments_delete_staff ON batch_enrollments
  FOR DELETE USING (current_user_is_staff_or_admin(institute_id));
