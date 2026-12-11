import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import * as repository from './expenses.repository.js';
import type { CreateExpenseInput, ExpenseQuery, ExpenseReportQuery } from './expenses.schema.js';
export const createExpensesService = () => ({
  create: (t:string,c:InstituteContext,v:CreateExpenseInput)=>repository.createExpense(t,c.instituteId,v),
  list: (t:string,c:InstituteContext,q:ExpenseQuery)=>repository.listExpenses(t,c.instituteId,q),
  get: async (t:string,c:InstituteContext,id:string)=>{const x=await repository.getExpense(t,c.instituteId,id);if(!x)throw new AppError(404,'EXPENSE_NOT_FOUND','Expense not found');return x;},
  void: (t:string,c:InstituteContext,id:string,reason:string)=>repository.voidExpense(t,c.instituteId,id,reason),
  report: (t:string,c:InstituteContext,q:ExpenseReportQuery)=>repository.reportExpenses(t,c.instituteId,q),
});
export type ExpensesService = ReturnType<typeof createExpensesService>;
export const expensesService = createExpensesService();
