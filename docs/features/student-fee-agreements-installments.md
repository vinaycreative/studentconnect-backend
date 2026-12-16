# Milestone 02 — BE-05: Fee Agreements & Installments

**Task:** STU-32  
**Status:** Implemented locally  
**Branch:** `feat/student-fee-agreements-installments`

## Scope and contracts

- Admission remains the atomic write boundary for the one enrollment-specific `student_fee_agreements` row and its initial `student_fee_installments` schedule.
- `GET /v1/institutes/:instituteId/fee-agreements` lists authorized agreements with embedded schedules, course/branch enrollment context, and pagination using batched queries (no N+1 agreement hydration). It supports `student_id`, `enrollment_id`, `branch_id`, and `due_status` filters. Each `financial_summary` includes `adjustment_net_amount`, `overdue_amount`, and `next_due_date` alongside paid/credited/outstanding balances.
- `GET /v1/institutes/:instituteId/fee-agreements/:agreementId` returns one agreement and its schedule.
- `GET /v1/institutes/:instituteId/fee-agreements/enrollment/:enrollmentId` returns the agreement for one enrollment.
- All agreement and installment reads require `fees.enabled`, an active subscription, `student.fees.read` or `student.fees.manage`, and enrollment branch authorization.

## Resolved decisions

- All monetary inputs are rounded/validated to two decimal places and persisted as `NUMERIC(14,2)`. Agreement totals are `base - discount - scholarship + additional charges`; fixed discounts cannot exceed the reference amount, percentage discounts are capped at 100%, and negative totals are rejected.
- The admission-time effective course/branch price is the immutable reference-price snapshot. A negotiated fee is represented by the stored discount and concession components; later course-price changes do not mutate the agreement.
- Additional charges are validated JSON objects with a nonblank name and positive two-decimal amount. Zero-fee agreements are valid and have no installment rows.
- Installments are numbered in request order, must be positive, and must reconcile exactly to the agreement amount. Due dates cannot precede the admission date. Due status is derived as upcoming, due today, or overdue from the calendar date; payment status is currently unpaid until BE-06 introduces confirmed allocations.
- BE-05 does not rewrite agreements or reschedule schedules. Adjustments, rescheduling, payments, allocations, refunds and corrections remain in BE-06/BE-07 as specified.

## Verification

Local migration replay, focused API tests, typecheck, lint, build and local database scenarios cover tenant/branch authorization, monetary precision, zero-fee agreements, schedule reconciliation and trigger rollback. No remote migration is applied.
