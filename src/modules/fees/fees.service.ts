import { AppError } from '../../shared/errors.js';
import type { FeesRepository } from './fees.repository.js';
import type {
  AllocateFeeInput,
  CreateFeeStructureInput,
  ListPaymentsQuery,
  ListPendingFeesQuery,
  RecordPaymentInput,
} from './fees.schema.js';

export function createFeesService(repo: FeesRepository) {
  return {
    async listFeeStructures(
      instituteId: string,
      filters: { courseId?: string; academicYearId?: string },
    ) {
      return repo.listFeeStructures(instituteId, filters);
    },

    async createFeeStructure(instituteId: string, input: CreateFeeStructureInput) {
      if (input.components && input.components.length > 0) {
        const sum = input.components.reduce((acc, c) => acc + c.amount, 0);
        if (Math.abs(sum - input.totalAmount) > 0.01) {
          throw new AppError(
            400,
            'COMPONENT_SUM_MISMATCH',
            `Component amounts sum (${sum}) does not match total amount (${input.totalAmount})`,
          );
        }
      }

      try {
        return await repo.createFeeStructure(instituteId, input);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('uq_fee_structures_name') || message.includes('unique constraint')) {
          throw new AppError(
            409,
            'FEE_STRUCTURE_CONFLICT',
            `Fee structure with name '${input.name}' already exists for this course and academic year`,
          );
        }
        throw new AppError(500, 'FEE_STRUCTURE_FAILED', `Failed to create fee structure: ${message}`);
      }
    },

    async getFeeStructure(instituteId: string, id: string) {
      const structure = await repo.getFeeStructureById(instituteId, id);
      if (!structure) {
        throw new AppError(404, 'FEE_STRUCTURE_NOT_FOUND', 'Fee structure not found');
      }
      return structure;
    },

    async allocateFee(instituteId: string, input: AllocateFeeInput) {
      const structure = await repo.getFeeStructureById(instituteId, input.feeStructureId);
      if (!structure) {
        throw new AppError(404, 'FEE_STRUCTURE_NOT_FOUND', 'Specified fee structure not found');
      }

      const discount = input.discountAmount ?? 0;
      if (discount > Number(structure.total_amount)) {
        throw new AppError(
          400,
          'DISCOUNT_EXCEEDS_TOTAL',
          `Discount (${discount}) cannot exceed fee structure total (${structure.total_amount})`,
        );
      }

      const finalAmount = Number(structure.total_amount) - discount;

      if (input.installments && input.installments.length > 0) {
        const installmentSum = input.installments.reduce((acc, inst) => acc + inst.amount, 0);
        if (Math.abs(installmentSum - finalAmount) > 0.01) {
          throw new AppError(
            400,
            'INSTALLMENT_SUM_MISMATCH',
            `Installment amounts sum (${installmentSum}) does not match final payable fee (${finalAmount})`,
          );
        }
      }

      let allocation;
      try {
        allocation = await repo.allocateFee(instituteId, input, Number(structure.total_amount), finalAmount);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('uq_student_fee_allocation') || message.includes('unique constraint')) {
          throw new AppError(
            409,
            'ALREADY_ALLOCATED',
            'This fee structure has already been allocated to this student',
          );
        }
        throw new AppError(500, 'ALLOCATION_FAILED', `Failed to allocate fee: ${message}`);
      }

      let installments: Awaited<ReturnType<typeof repo.createInstallments>> = [];
      if (input.installments && input.installments.length > 0) {
        installments = await repo.createInstallments(instituteId, allocation.id, input.installments);
      }

      return { allocation, installments };
    },

    async getStudentFees(instituteId: string, studentId: string) {
      const allocations = await repo.getAllocationsByStudent(instituteId, studentId);
      const allocationsWithInstallments = await Promise.all(
        allocations.map(async (alloc) => {
          const installments = await repo.getInstallmentsByAllocation(instituteId, alloc.id);
          return { ...alloc, installments };
        }),
      );

      const { payments } = await repo.listPayments(instituteId, { studentId, page: 1, limit: 100 });

      const totalAllocated = allocations.reduce((sum, a) => sum + Number(a.final_amount), 0);
      const totalPaid = allocations.reduce((sum, a) => sum + Number(a.paid_amount), 0);
      const totalDue = totalAllocated - totalPaid;

      return {
        studentId,
        allocations: allocationsWithInstallments,
        payments,
        summary: {
          totalAllocated,
          totalPaid,
          totalDue,
        },
      };
    },

    async recordPayment(instituteId: string, input: RecordPaymentInput, collectedBy?: string) {
      const allocation = await repo.getAllocationById(instituteId, input.allocationId);
      if (!allocation) {
        throw new AppError(404, 'ALLOCATION_NOT_FOUND', 'Fee allocation record not found');
      }

      const dueAmount = Number(allocation.final_amount) - Number(allocation.paid_amount);
      if (input.amountPaid > dueAmount + 0.01) {
        throw new AppError(
          400,
          'PAYMENT_EXCEEDS_DUE',
          `Payment amount (${input.amountPaid}) exceeds outstanding balance (${dueAmount})`,
        );
      }

      // Generate institute-unique receipt number
      const timestamp = Date.now().toString().slice(-6);
      const random = Math.floor(1000 + Math.random() * 9000);
      const receiptNumber = `REC-${timestamp}-${random}`;

      const payment = await repo.recordPayment(instituteId, input, receiptNumber, collectedBy);

      // Update allocation balance and status
      const newPaidAmount = Number(allocation.paid_amount) + input.amountPaid;
      const newStatus = newPaidAmount >= Number(allocation.final_amount) ? 'paid' : 'partially_paid';
      await repo.updateAllocationPaidAmount(allocation.id, newPaidAmount, newStatus);

      // If installment specified, update installment balance
      if (input.installmentId) {
        const installment = await repo.getInstallmentById(instituteId, input.installmentId);
        if (installment) {
          const newInstPaid = Number(installment.paid_amount) + input.amountPaid;
          const newInstStatus = newInstPaid >= Number(installment.amount) ? 'paid' : 'partially_paid';
          await repo.updateInstallmentPaidAmount(installment.id, newInstPaid, newInstStatus);
        }
      }

      return payment;
    },

    async listPayments(instituteId: string, query: ListPaymentsQuery) {
      const { payments, total } = await repo.listPayments(instituteId, query);
      return {
        payments,
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        },
      };
    },

    async getPaymentReceipt(instituteId: string, paymentId: string) {
      const payment = await repo.getPaymentById(instituteId, paymentId);
      if (!payment) {
        throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment record not found');
      }

      const allocation = await repo.getAllocationById(instituteId, payment.allocation_id);

      return {
        receiptNumber: payment.receipt_number,
        paymentDate: payment.payment_date,
        amountPaid: Number(payment.amount_paid),
        paymentMethod: payment.payment_method,
        transactionReference: payment.transaction_reference,
        student: {
          id: payment.student?.id ?? payment.student_id,
          admissionNumber: payment.student?.admission_number,
          fullName: `${payment.student?.first_name ?? ''} ${payment.student?.last_name ?? ''}`.trim(),
        },
        feeStructureName: allocation?.fee_structure?.name ?? 'Fee Payment',
        totalFee: Number(allocation?.final_amount ?? 0),
        totalPaidToDate: Number(allocation?.paid_amount ?? 0),
        remainingBalance: Number(allocation?.due_amount ?? 0),
      };
    },

    async listPendingFees(instituteId: string, query: ListPendingFeesQuery) {
      const { allocations, total } = await repo.listPendingFees(instituteId, query);
      return {
        allocations,
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        },
      };
    },

    async getSummaryReport(instituteId: string, academicYearId?: string) {
      return repo.getSummaryReport(instituteId, academicYearId);
    },
  };
}

export type FeesService = ReturnType<typeof createFeesService>;
