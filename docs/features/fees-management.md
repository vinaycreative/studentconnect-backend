# Feature: fees-management

- **Status:** Complete
- **Branch:** feat/fees-management
- **Owner/session:** Milestone 1 — Fees Management Core

## Goal & scope
- **Outcome:** Provide robust multi-tenant Fees Management for coaching institutes and junior colleges: customizable fee structures with component breakdowns, installment scheduling, student fee allocation with discounts, fee collection, receipt generation, pending fees monitoring, and revenue summary reports.
- **In scope:**
  - Database schema & RLS migration: `fee_structures`, `fee_structure_components`, `student_fee_allocations`, `fee_installments`, `fee_payments`.
  - Fee Structure API: create structures, define component breakdowns (Tuition, Lab, Exam), list and retrieve.
  - Student Fee Allocation API: assign structure to student, apply scholarships/discounts, generate installment schedules with due dates.
  - Fee Collection & Payment API: record offline/online payment (Cash, UPI, Card, Net Banking, Cheque), calculate remaining balances, update installment statuses, generate unique receipt numbers.
  - Pending Fees & Reports API: filter students with overdue or pending fees, aggregate revenue metrics (expected, collected, outstanding).
  - RBAC: Institute Admin and Staff can manage fee plans and collect payments; Students can view their own fee balances and payment receipts.
- **Out of scope (deferred):**
  - Live third-party payment gateway webhooks (e.g. Razorpay / Cashfree) — deferred to Milestone 2+.
  - Automated SMS/WhatsApp fee reminder delivery.

## Contracts

### 1. HTTP Boundaries & Endpoints
- `GET /v1/fees/structures`:
  - Auth: `requireAuth`, `requireTenant`
  - Query: `?courseId=uuid&academicYearId=uuid`
  - Output: `200 OK` with `{ data: FeeStructure[] }`
- `POST /v1/fees/structures`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff'])`
  - Body: `{ name: string, courseId: string, academicYearId: string, totalAmount: number, description?: string, components?: { name: string, amount: number }[] }`
  - Output: `201 Created` with `{ data: FeeStructure }`
- `GET /v1/fees/structures/:id`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: FeeStructureDetail }` (includes components)
- `POST /v1/fees/allocations`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff'])`
  - Body: `{ studentId: string, feeStructureId: string, academicYearId: string, discountAmount?: number, notes?: string, installments?: { installmentNumber: number, title: string, amount: number, dueDate: string }[] }`
  - Output: `201 Created` with `{ data: { allocation: StudentFeeAllocation, installments: FeeInstallment[] } }`
- `GET /v1/fees/students/:studentId`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: { studentId: string, allocations: StudentFeeAllocation[], payments: FeePayment[], summary: { totalAllocated: number, totalPaid: number, totalDue: number } } }`
- `POST /v1/fees/payments`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff'])`
  - Body: `{ studentId: string, allocationId: string, installmentId?: string, amountPaid: number, paymentMethod: 'cash'|'upi'|'card'|'net_banking'|'cheque'|'other', transactionReference?: string, paymentDate?: string, notes?: string }`
  - Output: `201 Created` with `{ data: FeePayment }`
- `GET /v1/fees/payments`:
  - Auth: `requireAuth`, `requireTenant`
  - Query: `?studentId=uuid&page=number&limit=number`
  - Output: `200 OK` with `{ data: FeePayment[], pagination: { page, limit, total, totalPages } }`
- `GET /v1/fees/payments/:id/receipt`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: FeeReceiptData }` (student name, receipt number, amount, payment method, date, allocation details)
- `GET /v1/fees/pending`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Query: `?page=number&limit=number&status=unpaid|partially_paid`
  - Output: `200 OK` with `{ data: PendingFeeStudent[], pagination: { page, limit, total, totalPages } }`
- `GET /v1/fees/reports/summary`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff'])`
  - Query: `?academicYearId=uuid`
  - Output: `200 OK` with `{ data: { totalExpected: number, totalCollected: number, totalOutstanding: number, totalTransactions: number } }`

### 2. Data & RLS Contracts
- Tables: `fee_structures`, `fee_structure_components`, `student_fee_allocations`, `fee_installments`, `fee_payments`.
- All tables carry `institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE` (components cascade from fee_structure).
- Non-bypassable PostgreSQL RLS active on all tables.
- Helper `current_user_is_staff_or_admin(institute_id)` restricts write access.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | SQL migration creates tables, foreign keys, indexes, and RLS policies | `supabase/migrations/20261123000002_fees_management.sql` | Done |
| AC-02 | Fee Structure API supports creating and listing plans with component breakdown | `tests/fees.test.ts` | Done |
| AC-03 | Fee Allocation API allocates fee plan to student with discount calculation and installment schedule | `tests/fees.test.ts` | Done |
| AC-04 | Fee Payment API records payments, updates paid/due balances, and generates unique receipt | `tests/fees.test.ts` | Done |
| AC-05 | Pending Fees & Revenue Summary APIs calculate outstanding balances and totals accurately | `tests/fees.test.ts` | Done |
| AC-06 | Cross-tenant and RBAC isolation blocks unauthorized operations and student cross-read | `tests/fees.test.ts` | Done |

## Plan / checkpoints
- [x] Checkpoint 1: Feature scope & contract design
- [x] Checkpoint 2: Migration authoring (fee tables, indexes, constraints, RLS)
- [x] Checkpoint 3: Zod schemas & repository implementation
- [x] Checkpoint 4: Service, controller, and routes implementation
- [x] Checkpoint 5: Comprehensive unit/integration tests and verification (43 tests total passing)
- [x] Checkpoint 6: Route registration in `src/app.ts` and documentation update
