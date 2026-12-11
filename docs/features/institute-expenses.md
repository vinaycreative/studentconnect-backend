# Institute Expense Management (BE-08 / STU-35)

## Scope

Records lightweight operational institute expenses independently from student fee finance and SaaS subscription billing. Payroll, vendors, taxation, accounting ledgers and payment processing are out of scope.

## API

- `POST /v1/institutes/:instituteId/expenses` records an institute-wide (`branch_id: null`) or branch expense.
- `GET /v1/institutes/:instituteId/expenses` lists authorized expenses with branch, category, payment method and date filters.
- `GET /v1/institutes/:instituteId/expenses/:expenseId` reads one authorized expense.
- `POST /v1/institutes/:instituteId/expenses/:expenseId/void` voids an incorrect expense with a required reason.
- `GET /v1/institutes/:instituteId/expenses/report` returns effective totals grouped by category, payment method and branch.

All endpoints require an active subscription, the existing `fees.enabled` entitlement, institute authentication, and `finance.expenses.read` or `finance.expenses.manage`. A correction preserves the original row and excludes it from effective reports; a replacement is a new expense with its own idempotency key.

## Decisions

- Categories are the approved eight values: `rent`, `utilities`, `salary`, `maintenance`, `office_supplies`, `marketing`, `academic_materials`, and `other`.
- Payment methods reuse the approved external collection values: `cash`, `upi`, `bank_transfer`, `cheque`, `card`, and `other`.
- Expense codes are generated transactionally as institute-scoped `EXP-YYYY-######` identifiers. They are historical and are never reused.
- Expense creation is idempotent per institute. Incompatible reuse is rejected.
- Amounts are positive `NUMERIC(14,2)` values and API/database validation rejects excess precision.
- Institute-wide expenses and visibility require owner/all-branch access. Branch expenses require access to that active branch.
- Corrections are append-only at the business level: void the original with an actor, timestamp and reason, then create a replacement if needed. No audit table or second expense table is introduced.
- Supporting files must already exist in the shared private file metadata layer, belong to the same institute, be available, and not be deleted.
