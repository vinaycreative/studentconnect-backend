import { userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { CreateExpenseInput, ExpenseQuery, ExpenseReportQuery } from './expenses.schema.js';

const dbFor = (token: string) => userDb(token);
const mapError = (e: { code?: string; message?: string }): never => {
  const m = e.message ?? '';
  const map: Array<[string, number, string, string]> = [
    ['IDEMPOTENCY_KEY_REUSE',409,'IDEMPOTENCY_KEY_REUSE','The idempotency key was already used with different expense details'],
    ['IDEMPOTENCY_KEY_REQUIRED',400,'IDEMPOTENCY_KEY_REQUIRED','An idempotency key is required'],
    ['EXPENSE_NOT_FOUND',404,'EXPENSE_NOT_FOUND','Expense not found'], ['FILE_NOT_FOUND',404,'FILE_NOT_FOUND','Supporting file not found'],
    ['EXPENSE_ACCESS_DENIED',403,'EXPENSE_ACCESS_DENIED','You do not have permission to manage this expense'], ['BRANCH_NOT_ACTIVE',409,'BRANCH_NOT_ACTIVE','The branch is not active'],
    ['INVALID_EXPENSE_AMOUNT',400,'INVALID_EXPENSE_AMOUNT','Expense amount must be positive with at most two decimals'], ['INVALID_EXPENSE_CATEGORY',400,'INVALID_EXPENSE_CATEGORY','Invalid expense category'], ['INVALID_EXPENSE_PAYMENT_METHOD',400,'INVALID_EXPENSE_PAYMENT_METHOD','Invalid expense payment method'], ['INVALID_EXPENSE_TITLE',400,'INVALID_EXPENSE_TITLE','Expense title is required'], ['VOID_REASON_REQUIRED',400,'VOID_REASON_REQUIRED','A void reason is required'],
  ];
  const found = map.find(([key]) => m.includes(key));
  if (found) throw new AppError(found[1], found[2], found[3]);
  if (e.code === '23505') throw new AppError(409, 'DUPLICATE_RESOURCE', 'The expense already exists');
  throw new AppError(400, 'EXPENSE_OPERATION_FAILED', 'Unable to complete the expense operation');
};
const rpc = async (token: string, name: string, args: Record<string, unknown>) => { const { data, error } = await dbFor(token).rpc(name as never, args as never); if (error) mapError(error); return data; };
export const createExpense = (t: string, i: string, v: CreateExpenseInput) => rpc(t, 'record_institute_expense', { p_institute_id:i, p_branch_id:v.branch_id ?? null, p_category:v.category, p_title:v.title, p_description:v.description ?? null, p_amount:v.amount, p_expense_date:v.expense_date ?? null, p_payment_method:v.payment_method, p_paid_to:v.paid_to ?? null, p_transaction_reference:v.transaction_reference ?? null, p_file_id:v.file_id ?? null, p_idempotency_key:v.idempotency_key });
export const voidExpense = (t: string, i: string, id: string, reason: string) => rpc(t, 'void_institute_expense', { p_institute_id:i, p_expense_id:id, p_reason:reason });
export async function listExpenses(t: string, i: string, q: ExpenseQuery) { let r = dbFor(t).from('institute_expenses').select('*',{count:'exact'}).eq('institute_id',i).order('expense_date',{ascending:false}).order('created_at',{ascending:false}).range(q.offset,q.offset+q.limit-1); if(q.branch_id)r=r.eq('branch_id',q.branch_id); if(q.category)r=r.eq('category',q.category); if(q.payment_method)r=r.eq('payment_method',q.payment_method); if(q.from)r=r.gte('expense_date',q.from); if(q.to)r=r.lte('expense_date',q.to); if(!q.include_voided)r=r.is('voided_at',null); const {data,count,error}=await r; if(error)throw error; return {expenses:data??[],total:count??0}; }
export async function getExpense(t: string, i: string, id: string) { const {data,error}=await dbFor(t).from('institute_expenses').select('*').eq('institute_id',i).eq('id',id).maybeSingle(); if(error)throw error; return data; }
const cents = (value: string | number) => Math.round(Number(value) * 100);
export async function reportExpenses(t: string, i: string, q: ExpenseReportQuery) { let r=dbFor(t).from('institute_expenses').select('amount,category,payment_method,branch_id').eq('institute_id',i).is('voided_at',null); if(q.branch_id)r=r.eq('branch_id',q.branch_id); if(q.category)r=r.eq('category',q.category); if(q.payment_method)r=r.eq('payment_method',q.payment_method); if(q.from)r=r.gte('expense_date',q.from); if(q.to)r=r.lte('expense_date',q.to); const {data,error}=await r; if(error)throw error; const rows=(data??[]) as Array<{amount:string|number;category:string;payment_method:string;branch_id:string|null}>; const sum=(xs:typeof rows)=>xs.reduce((n,x)=>n+cents(x.amount),0); const group=(key:(x:typeof rows[number])=>string)=>Object.fromEntries([...new Set(rows.map(key))].sort().map(k=>[k,(sum(rows.filter(x=>key(x)===k))/100).toFixed(2)])); return {from:q.from??null,to:q.to??null,total_expense_count:rows.length,total_amount:(sum(rows)/100).toFixed(2),by_category:group(x=>x.category),by_payment_method:group(x=>x.payment_method),by_branch:group(x=>x.branch_id??'institute')}; }
