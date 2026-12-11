import { z } from 'zod';

const uuid = z.uuid('Invalid ID');
const money = z.coerce.number().finite().positive().refine((v) => Math.round(v * 100) === v * 100, 'Amount must have at most two decimals');
const date = z.string().date();
const categories = ['rent','utilities','salary','maintenance','office_supplies','marketing','academic_materials','other'] as const;
const methods = ['cash','upi','bank_transfer','cheque','card','other'] as const;
const booleanQuery = z.preprocess((value) => value === 'true' ? true : value === 'false' ? false : value, z.boolean());

export const expenseParams = z.object({ instituteId: uuid, expenseId: uuid });
export const createExpenseInput = z.object({ branch_id: uuid.nullable().optional(), category: z.enum(categories), title: z.string().trim().min(1).max(200), description: z.string().trim().max(2000).nullable().optional(), amount: money, expense_date: date.optional(), payment_method: z.enum(methods), paid_to: z.string().trim().max(200).nullable().optional(), transaction_reference: z.string().trim().max(200).nullable().optional(), file_id: uuid.nullable().optional(), idempotency_key: z.string().trim().min(8).max(160) }).strict();
export const expenseQuery = z.object({ branch_id: uuid.optional(), category: z.enum(categories).optional(), payment_method: z.enum(methods).optional(), from: date.optional(), to: date.optional(), include_voided: booleanQuery.default(false), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) });
export const expenseReportQuery = expenseQuery.omit({ limit: true, offset: true, include_voided: true });
export const voidExpenseInput = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();
export type CreateExpenseInput = z.infer<typeof createExpenseInput>;
export type ExpenseQuery = z.infer<typeof expenseQuery>;
export type ExpenseReportQuery = z.infer<typeof expenseReportQuery>;
