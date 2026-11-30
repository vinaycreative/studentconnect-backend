-- 20261123000005_academic_management.sql
-- Migration: Academic Management (Question Bank, Exams, Exam Questions, Exam Results, RLS)

-- 1. QUESTIONS TABLE
CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  course_id UUID REFERENCES courses(id) ON DELETE SET NULL,
  subject TEXT NOT NULL,
  topic TEXT,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  type TEXT NOT NULL CHECK (type IN ('mcq_single', 'mcq_multiple', 'numerical', 'descriptive')),
  question_text TEXT NOT NULL,
  options JSONB DEFAULT '[]'::jsonb,
  correct_answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  explanation TEXT,
  default_marks NUMERIC(6, 2) NOT NULL DEFAULT 1.00 CHECK (default_marks >= 0),
  negative_marks NUMERIC(6, 2) NOT NULL DEFAULT 0.00 CHECK (negative_marks >= 0),
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. EXAMS TABLE
CREATE TABLE IF NOT EXISTS exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  course_id UUID REFERENCES courses(id) ON DELETE SET NULL,
  batch_id UUID REFERENCES batches(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  code TEXT NOT NULL,
  description TEXT,
  exam_type TEXT NOT NULL CHECK (exam_type IN ('practice', 'mock_test', 'unit_test', 'midterm', 'final')),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  total_marks NUMERIC(6, 2) NOT NULL CHECK (total_marks > 0),
  passing_marks NUMERIC(6, 2) NOT NULL CHECK (passing_marks >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'ongoing', 'completed', 'cancelled')),
  scheduled_start_time TIMESTAMPTZ,
  scheduled_end_time TIMESTAMPTZ,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. EXAM_QUESTIONS LINKING TABLE
CREATE TABLE IF NOT EXISTS exam_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  section_name TEXT NOT NULL DEFAULT 'Default',
  order_index INTEGER NOT NULL DEFAULT 1,
  marks NUMERIC(6, 2) NOT NULL CHECK (marks >= 0),
  negative_marks NUMERIC(6, 2) NOT NULL DEFAULT 0.00 CHECK (negative_marks >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(exam_id, question_id)
);

-- 4. EXAM_RESULTS TABLE
CREATE TABLE IF NOT EXISTS exam_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  batch_id UUID REFERENCES batches(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'evaluated' CHECK (status IN ('submitted', 'evaluated', 'absent')),
  marks_obtained NUMERIC(6, 2) NOT NULL DEFAULT 0.00 CHECK (marks_obtained >= 0),
  max_marks NUMERIC(6, 2) NOT NULL CHECK (max_marks > 0),
  percentage NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
  rank INTEGER,
  grade TEXT,
  passed BOOLEAN NOT NULL DEFAULT false,
  remarks TEXT,
  evaluated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(exam_id, student_id)
);

-- INDEXES
CREATE INDEX IF NOT EXISTS idx_questions_institute ON questions(institute_id);
CREATE INDEX IF NOT EXISTS idx_questions_subject ON questions(institute_id, subject);
CREATE INDEX IF NOT EXISTS idx_questions_difficulty ON questions(institute_id, difficulty);

CREATE INDEX IF NOT EXISTS idx_exams_institute ON exams(institute_id);
CREATE INDEX IF NOT EXISTS idx_exams_batch ON exams(institute_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_exams_status ON exams(institute_id, status);

CREATE INDEX IF NOT EXISTS idx_exam_questions_exam ON exam_questions(institute_id, exam_id);
CREATE INDEX IF NOT EXISTS idx_exam_questions_question ON exam_questions(question_id);

CREATE INDEX IF NOT EXISTS idx_exam_results_exam ON exam_results(institute_id, exam_id);
CREATE INDEX IF NOT EXISTS idx_exam_results_student ON exam_results(institute_id, student_id);

-- ROW LEVEL SECURITY (RLS)
ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_results ENABLE ROW LEVEL SECURITY;

-- Helper function to check institute permissions
CREATE OR REPLACE FUNCTION current_user_has_academic_access(record_institute_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN record_institute_id = NULLIF(current_setting('request.jwt.claims', true)::jsonb->>'institute_id', '')::uuid;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Questions RLS
CREATE POLICY "Institutes access their own questions"
  ON questions
  FOR ALL
  USING (current_user_has_academic_access(institute_id))
  WITH CHECK (current_user_has_academic_access(institute_id));

-- Exams RLS
CREATE POLICY "Institutes access their own exams"
  ON exams
  FOR ALL
  USING (current_user_has_academic_access(institute_id))
  WITH CHECK (current_user_has_academic_access(institute_id));

-- Exam Questions RLS
CREATE POLICY "Institutes access their own exam questions"
  ON exam_questions
  FOR ALL
  USING (current_user_has_academic_access(institute_id))
  WITH CHECK (current_user_has_academic_access(institute_id));

-- Exam Results RLS
CREATE POLICY "Institutes access their own exam results"
  ON exam_results
  FOR ALL
  USING (current_user_has_academic_access(institute_id))
  WITH CHECK (current_user_has_academic_access(institute_id));
