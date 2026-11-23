-- Migration: 20261123000002_fees_management.sql
-- Description: Schema, tables, constraints, indexes, and RLS policies for Fee Structures, Allocations, Installments, and Payments.

-- =============================================================================
-- 1. Fee Structures Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS fee_structures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  academic_year_id UUID NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  total_amount NUMERIC(10, 2) NOT NULL CHECK (total_amount >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_fee_structures_name UNIQUE (institute_id, course_id, academic_year_id, name)
);

-- =============================================================================
-- 2. Fee Structure Components Table (Tuition, Lab, Exam fees breakdown)
-- =============================================================================
CREATE TABLE IF NOT EXISTS fee_structure_components (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fee_structure_id UUID NOT NULL REFERENCES fee_structures(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  amount NUMERIC(10, 2) NOT NULL CHECK (amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- 3. Student Fee Allocations Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS student_fee_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  fee_structure_id UUID NOT NULL REFERENCES fee_structures(id) ON DELETE RESTRICT,
  academic_year_id UUID NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  total_amount NUMERIC(10, 2) NOT NULL CHECK (total_amount >= 0),
  discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (discount_amount >= 0),
  final_amount NUMERIC(10, 2) NOT NULL CHECK (final_amount >= 0),
  paid_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (paid_amount >= 0),
  due_amount NUMERIC(10, 2) GENERATED ALWAYS AS (final_amount - paid_amount) STORED,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partially_paid', 'paid', 'waived')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_student_fee_allocation UNIQUE (institute_id, student_id, fee_structure_id)
);

-- =============================================================================
-- 4. Fee Installments Table
-- =============================================================================
CREATE TABLE IF NOT EXISTS fee_installments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  allocation_id UUID NOT NULL REFERENCES student_fee_allocations(id) ON DELETE CASCADE,
  installment_number INT NOT NULL,
  title TEXT NOT NULL,
  amount NUMERIC(10, 2) NOT NULL CHECK (amount >= 0),
  due_date DATE NOT NULL,
  paid_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (paid_amount >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'partially_paid', 'paid', 'overdue')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- 5. Fee Payments Table (Collections & Receipts)
-- =============================================================================
CREATE TABLE IF NOT EXISTS fee_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  allocation_id UUID NOT NULL REFERENCES student_fee_allocations(id) ON DELETE RESTRICT,
  installment_id UUID REFERENCES fee_installments(id) ON DELETE SET NULL,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  receipt_number TEXT NOT NULL,
  amount_paid NUMERIC(10, 2) NOT NULL CHECK (amount_paid > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi', 'card', 'net_banking', 'cheque', 'other')),
  transaction_reference TEXT,
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  collected_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_fee_payments_receipt UNIQUE (institute_id, receipt_number)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_fee_structures_institute ON fee_structures(institute_id);
CREATE INDEX IF NOT EXISTS idx_fee_components_structure ON fee_structure_components(fee_structure_id);
CREATE INDEX IF NOT EXISTS idx_allocations_institute ON student_fee_allocations(institute_id);
CREATE INDEX IF NOT EXISTS idx_allocations_student ON student_fee_allocations(student_id);
CREATE INDEX IF NOT EXISTS idx_installments_allocation ON fee_installments(allocation_id);
CREATE INDEX IF NOT EXISTS idx_payments_institute ON fee_payments(institute_id);
CREATE INDEX IF NOT EXISTS idx_payments_student ON fee_payments(student_id);
CREATE INDEX IF NOT EXISTS idx_payments_allocation ON fee_payments(allocation_id);
CREATE INDEX IF NOT EXISTS idx_payments_receipt ON fee_payments(receipt_number);

-- =============================================================================
-- 6. Row-Level Security (RLS) Activation & Policies
-- =============================================================================
ALTER TABLE fee_structures ENABLE ROW LEVEL SECURITY;
ALTER TABLE fee_structure_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_fee_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE fee_installments ENABLE ROW LEVEL SECURITY;
ALTER TABLE fee_payments ENABLE ROW LEVEL SECURITY;

-- Fee Structures: members can read; staff/admins can manage
CREATE POLICY fee_structures_select_member ON fee_structures
  FOR SELECT USING (current_user_is_member(institute_id));

CREATE POLICY fee_structures_insert_staff ON fee_structures
  FOR INSERT WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY fee_structures_update_staff ON fee_structures
  FOR UPDATE USING (current_user_is_staff_or_admin(institute_id))
  WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY fee_structures_delete_admin ON fee_structures
  FOR DELETE USING (current_user_is_admin(institute_id));

-- Fee Components: can read if parent structure is accessible
CREATE POLICY fee_components_select ON fee_structure_components
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM fee_structures fs
      WHERE fs.id = fee_structure_components.fee_structure_id
        AND current_user_is_member(fs.institute_id)
    )
  );

CREATE POLICY fee_components_manage_staff ON fee_structure_components
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM fee_structures fs
      WHERE fs.id = fee_structure_components.fee_structure_id
        AND current_user_is_staff_or_admin(fs.institute_id)
    )
  );

-- Student Fee Allocations: staff/admins manage; students view their own
CREATE POLICY allocations_select_authorized ON student_fee_allocations
  FOR SELECT USING (
    current_user_is_staff_or_admin(institute_id)
    OR (
      current_user_is_member(institute_id)
      AND EXISTS (
        SELECT 1 FROM students s
        WHERE s.id = student_fee_allocations.student_id
          AND s.user_id = auth.uid()
      )
    )
  );

CREATE POLICY allocations_insert_staff ON student_fee_allocations
  FOR INSERT WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY allocations_update_staff ON student_fee_allocations
  FOR UPDATE USING (current_user_is_staff_or_admin(institute_id))
  WITH CHECK (current_user_is_staff_or_admin(institute_id));

-- Fee Installments: staff/admins manage; students view their own
CREATE POLICY installments_select_authorized ON fee_installments
  FOR SELECT USING (
    current_user_is_staff_or_admin(institute_id)
    OR (
      current_user_is_member(institute_id)
      AND EXISTS (
        SELECT 1 FROM student_fee_allocations a
        JOIN students s ON s.id = a.student_id
        WHERE a.id = fee_installments.allocation_id
          AND s.user_id = auth.uid()
      )
    )
  );

CREATE POLICY installments_insert_staff ON fee_installments
  FOR INSERT WITH CHECK (current_user_is_staff_or_admin(institute_id));

CREATE POLICY installments_update_staff ON fee_installments
  FOR UPDATE USING (current_user_is_staff_or_admin(institute_id))
  WITH CHECK (current_user_is_staff_or_admin(institute_id));

-- Fee Payments: staff/admins manage; students view their own
CREATE POLICY payments_select_authorized ON fee_payments
  FOR SELECT USING (
    current_user_is_staff_or_admin(institute_id)
    OR (
      current_user_is_member(institute_id)
      AND EXISTS (
        SELECT 1 FROM students s
        WHERE s.id = fee_payments.student_id
          AND s.user_id = auth.uid()
      )
    )
  );

CREATE POLICY payments_insert_staff ON fee_payments
  FOR INSERT WITH CHECK (current_user_is_staff_or_admin(institute_id));
