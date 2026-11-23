import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AllocateFeeInput,
  CreateFeeStructureInput,
  FeeInstallmentInput,
  ListPaymentsQuery,
  ListPendingFeesQuery,
  RecordPaymentInput,
} from './fees.schema.js';

export interface FeeStructureRecord {
  id: string;
  institute_id: string;
  branch_id: string | null;
  course_id: string;
  academic_year_id: string;
  name: string;
  total_amount: number;
  currency: string;
  description: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  components?: FeeComponentRecord[];
}

export interface FeeComponentRecord {
  id: string;
  fee_structure_id: string;
  name: string;
  amount: number;
  created_at: string;
}

export interface StudentFeeAllocationRecord {
  id: string;
  institute_id: string;
  student_id: string;
  fee_structure_id: string;
  academic_year_id: string;
  total_amount: number;
  discount_amount: number;
  final_amount: number;
  paid_amount: number;
  due_amount: number;
  status: 'unpaid' | 'partially_paid' | 'paid' | 'waived';
  notes: string | null;
  created_at: string;
  updated_at: string;
  fee_structure?: FeeStructureRecord;
  student?: {
    id: string;
    admission_number: string;
    first_name: string;
    last_name: string;
    phone: string | null;
  };
}

export interface FeeInstallmentRecord {
  id: string;
  institute_id: string;
  allocation_id: string;
  installment_number: number;
  title: string;
  amount: number;
  due_date: string;
  paid_amount: number;
  status: 'pending' | 'partially_paid' | 'paid' | 'overdue';
  created_at: string;
  updated_at: string;
}

export interface FeePaymentRecord {
  id: string;
  institute_id: string;
  allocation_id: string;
  installment_id: string | null;
  student_id: string;
  receipt_number: string;
  amount_paid: number;
  payment_method: string;
  transaction_reference: string | null;
  payment_date: string;
  collected_by: string | null;
  notes: string | null;
  created_at: string;
  student?: {
    id: string;
    admission_number: string;
    first_name: string;
    last_name: string;
  };
}

export function createFeesRepository(db: SupabaseClient) {
  return {
    async listFeeStructures(
      instituteId: string,
      filters: { courseId?: string; academicYearId?: string },
    ): Promise<FeeStructureRecord[]> {
      let query = db
        .from('fee_structures')
        .select('*, components:fee_structure_components(*)')
        .eq('institute_id', instituteId)
        .order('name', { ascending: true });

      if (filters.courseId) query = query.eq('course_id', filters.courseId);
      if (filters.academicYearId) query = query.eq('academic_year_id', filters.academicYearId);

      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as FeeStructureRecord[];
    },

    async createFeeStructure(
      instituteId: string,
      input: CreateFeeStructureInput,
    ): Promise<FeeStructureRecord> {
      const { data: structure, error: structError } = await db
        .from('fee_structures')
        .insert({
          institute_id: instituteId,
          course_id: input.courseId,
          academic_year_id: input.academicYearId,
          branch_id: input.branchId ?? null,
          name: input.name,
          total_amount: input.totalAmount,
          description: input.description ?? null,
          status: 'active',
        })
        .select('*')
        .single();

      if (structError) throw structError;

      let components: FeeComponentRecord[] = [];
      if (input.components && input.components.length > 0) {
        const componentRows = input.components.map((c) => ({
          fee_structure_id: structure.id,
          name: c.name,
          amount: c.amount,
        }));
        const { data: compData, error: compError } = await db
          .from('fee_structure_components')
          .insert(componentRows)
          .select('*');

        if (compError) throw compError;
        components = (compData ?? []) as FeeComponentRecord[];
      }

      return { ...(structure as FeeStructureRecord), components };
    },

    async getFeeStructureById(instituteId: string, id: string): Promise<FeeStructureRecord | null> {
      const { data, error } = await db
        .from('fee_structures')
        .select('*, components:fee_structure_components(*)')
        .eq('institute_id', instituteId)
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as FeeStructureRecord) ?? null;
    },

    async allocateFee(
      instituteId: string,
      input: AllocateFeeInput,
      totalAmount: number,
      finalAmount: number,
    ): Promise<StudentFeeAllocationRecord> {
      const { data, error } = await db
        .from('student_fee_allocations')
        .insert({
          institute_id: instituteId,
          student_id: input.studentId,
          fee_structure_id: input.feeStructureId,
          academic_year_id: input.academicYearId,
          total_amount: totalAmount,
          discount_amount: input.discountAmount ?? 0,
          final_amount: finalAmount,
          paid_amount: 0,
          status: 'unpaid',
          notes: input.notes ?? null,
        })
        .select('*')
        .single();

      if (error) throw error;
      return data as StudentFeeAllocationRecord;
    },

    async createInstallments(
      instituteId: string,
      allocationId: string,
      installments: FeeInstallmentInput[],
    ): Promise<FeeInstallmentRecord[]> {
      const rows = installments.map((inst) => ({
        institute_id: instituteId,
        allocation_id: allocationId,
        installment_number: inst.installmentNumber,
        title: inst.title,
        amount: inst.amount,
        due_date: inst.dueDate,
        paid_amount: 0,
        status: 'pending',
      }));

      const { data, error } = await db
        .from('fee_installments')
        .insert(rows)
        .select('*');

      if (error) throw error;
      return (data ?? []) as FeeInstallmentRecord[];
    },

    async getAllocationById(
      instituteId: string,
      id: string,
    ): Promise<StudentFeeAllocationRecord | null> {
      const { data, error } = await db
        .from('student_fee_allocations')
        .select('*, fee_structure:fee_structures(*)')
        .eq('institute_id', instituteId)
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as StudentFeeAllocationRecord) ?? null;
    },

    async getAllocationsByStudent(
      instituteId: string,
      studentId: string,
    ): Promise<StudentFeeAllocationRecord[]> {
      const { data, error } = await db
        .from('student_fee_allocations')
        .select('*, fee_structure:fee_structures(*)')
        .eq('institute_id', instituteId)
        .eq('student_id', studentId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return (data ?? []) as StudentFeeAllocationRecord[];
    },

    async getInstallmentsByAllocation(
      instituteId: string,
      allocationId: string,
    ): Promise<FeeInstallmentRecord[]> {
      const { data, error } = await db
        .from('fee_installments')
        .select('*')
        .eq('institute_id', instituteId)
        .eq('allocation_id', allocationId)
        .order('installment_number', { ascending: true });

      if (error) throw error;
      return (data ?? []) as FeeInstallmentRecord[];
    },

    async getInstallmentById(
      instituteId: string,
      id: string,
    ): Promise<FeeInstallmentRecord | null> {
      const { data, error } = await db
        .from('fee_installments')
        .select('*')
        .eq('institute_id', instituteId)
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as FeeInstallmentRecord) ?? null;
    },

    async recordPayment(
      instituteId: string,
      input: RecordPaymentInput,
      receiptNumber: string,
      collectedBy?: string,
    ): Promise<FeePaymentRecord> {
      const { data, error } = await db
        .from('fee_payments')
        .insert({
          institute_id: instituteId,
          allocation_id: input.allocationId,
          installment_id: input.installmentId ?? null,
          student_id: input.studentId,
          receipt_number: receiptNumber,
          amount_paid: input.amountPaid,
          payment_method: input.paymentMethod,
          transaction_reference: input.transactionReference ?? null,
          payment_date: input.paymentDate ?? new Date().toISOString().slice(0, 10),
          collected_by: collectedBy ?? null,
          notes: input.notes ?? null,
        })
        .select('*')
        .single();

      if (error) throw error;
      return data as FeePaymentRecord;
    },

    async updateAllocationPaidAmount(
      allocationId: string,
      newPaidAmount: number,
      status: string,
    ): Promise<void> {
      const { error } = await db
        .from('student_fee_allocations')
        .update({
          paid_amount: newPaidAmount,
          status,
          updated_at: new Date().toISOString(),
        })
        .eq('id', allocationId);

      if (error) throw error;
    },

    async updateInstallmentPaidAmount(
      installmentId: string,
      newPaidAmount: number,
      status: string,
    ): Promise<void> {
      const { error } = await db
        .from('fee_installments')
        .update({
          paid_amount: newPaidAmount,
          status,
          updated_at: new Date().toISOString(),
        })
        .eq('id', installmentId);

      if (error) throw error;
    },

    async listPayments(
      instituteId: string,
      query: ListPaymentsQuery,
    ): Promise<{ payments: FeePaymentRecord[]; total: number }> {
      const offset = (query.page - 1) * query.limit;

      let baseQuery = db
        .from('fee_payments')
        .select('*, student:students(id, admission_number, first_name, last_name)', { count: 'exact' })
        .eq('institute_id', instituteId);

      if (query.studentId) baseQuery = baseQuery.eq('student_id', query.studentId);
      if (query.allocationId) baseQuery = baseQuery.eq('allocation_id', query.allocationId);

      const { data, error, count } = await baseQuery
        .order('created_at', { ascending: false })
        .range(offset, offset + query.limit - 1);

      if (error) throw error;

      return {
        payments: (data ?? []) as FeePaymentRecord[],
        total: count ?? 0,
      };
    },

    async getPaymentById(instituteId: string, id: string): Promise<FeePaymentRecord | null> {
      const { data, error } = await db
        .from('fee_payments')
        .select('*, student:students(id, admission_number, first_name, last_name)')
        .eq('institute_id', instituteId)
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as FeePaymentRecord) ?? null;
    },

    async listPendingFees(
      instituteId: string,
      query: ListPendingFeesQuery,
    ): Promise<{ allocations: StudentFeeAllocationRecord[]; total: number }> {
      const offset = (query.page - 1) * query.limit;

      let baseQuery = db
        .from('student_fee_allocations')
        .select(
          '*, fee_structure:fee_structures(id, name), student:students(id, admission_number, first_name, last_name, phone)',
          { count: 'exact' },
        )
        .eq('institute_id', instituteId);

      if (query.status) {
        baseQuery = baseQuery.eq('status', query.status);
      } else {
        baseQuery = baseQuery.in('status', ['unpaid', 'partially_paid']);
      }

      const { data, error, count } = await baseQuery
        .order('created_at', { ascending: false })
        .range(offset, offset + query.limit - 1);

      if (error) throw error;

      return {
        allocations: (data ?? []) as StudentFeeAllocationRecord[],
        total: count ?? 0,
      };
    },

    async getSummaryReport(
      instituteId: string,
      academicYearId?: string,
    ): Promise<{
      totalExpected: number;
      totalCollected: number;
      totalOutstanding: number;
      totalTransactions: number;
    }> {
      let query = db
        .from('student_fee_allocations')
        .select('final_amount, paid_amount, due_amount')
        .eq('institute_id', instituteId);

      if (academicYearId) query = query.eq('academic_year_id', academicYearId);

      const { data, error } = await query;
      if (error) throw error;

      const rows = data ?? [];
      const totalExpected = rows.reduce((sum, r) => sum + Number(r.final_amount), 0);
      const totalCollected = rows.reduce((sum, r) => sum + Number(r.paid_amount), 0);
      const totalOutstanding = rows.reduce((sum, r) => sum + Number(r.due_amount), 0);

      const { count: txCount, error: txError } = await db
        .from('fee_payments')
        .select('*', { count: 'exact', head: true })
        .eq('institute_id', instituteId);

      if (txError) throw txError;

      return {
        totalExpected,
        totalCollected,
        totalOutstanding,
        totalTransactions: txCount ?? 0,
      };
    },
  };
}

export type FeesRepository = ReturnType<typeof createFeesRepository>;
