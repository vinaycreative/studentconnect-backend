# Milestone 02 — BE-06: Fee Collections & Receipts

**Task:** STU-33  
**Status:** Implemented locally  
**Branch:** `feat/student-fee-collections-receipts`

## Scope and contracts

- `POST /v1/institutes/:instituteId/fee-agreements/:agreementId/payments` records an externally collected payment. The request requires the collection `branch_id` and tenant-scoped `idempotency_key`.
- `POST /v1/institutes/:instituteId/payments/:paymentId/confirm` confirms a pending payment.
- `POST /v1/institutes/:instituteId/payments/:paymentId/allocate` appends an authorized manual allocation set.
- `GET /v1/institutes/:instituteId/payments`, `GET /v1/institutes/:instituteId/payments/:paymentId`, `GET /v1/institutes/:instituteId/payments/:paymentId/receipt`, `GET /v1/institutes/:instituteId/receipts`, and `GET /v1/institutes/:instituteId/receipts/:receiptId` expose authorized history and immutable receipt snapshots. `GET /payments` and `GET /receipts` support `student_id`, `enrollment_id`, and `fee_agreement_id` filters scoped under RLS, and `GET /payments` batch-hydrates `enrollment_id`, `allocations`, and `receipt` summary metadata.
- `GET /v1/institutes/:instituteId/fee-collections/report` derives confirmed gross collections, allocation totals, unallocated credit and payment-method totals.

All mutations require `fees.enabled`, an active subscription, `student.fees.manage`, active collection branch authorization and access to the agreement's enrollment branch. Reads require `student.fees.read` or `student.fees.manage` and the same tenant/branch boundary. The predefined Receptionist role has fee-management access because front-desk admission completion includes recording the initial payment; Counselor remains read-only and Accountant retains fee-management access.

## Resolved decisions

- Newly recorded payments are confirmed by default; `pending` is supported for externally collected records awaiting confirmation. Pending, failed and voided rows never contribute to balances or receipts.
- Confirmed payments allocate oldest effective installments first by due date, installment number and ID. Excess remains unallocated credit on the same agreement. Manual allocation is append-only and cannot cross agreements or exceed payment/installment balances.
- Recording, confirmation, automatic allocation and receipt metadata issuance occur in one PostgreSQL transaction. The fee agreement is locked first.
- Payment idempotency compares agreement, amount and method and replays the original result. Incompatible key reuse is rejected.
- Receipt numbers are institute-unique sequential numbers in `RCP-YYYY-######`, serialized with an institute transaction advisory lock. Receipt snapshots retain institute, branch, student, enrollment, course and payment details.
- Refunds, adjustments, installment rescheduling, payment voids, allocation reversals and correction workflows remain BE-07. The allocation table does not introduce the future refund foreign key until the approved refund table exists.

## Verification

- Local migration replay succeeded with `npm run supabase:reset`; no remote migration was applied.
- The focused local integration test covers partial collection, oldest-first allocation, pending confirmation, advance/unallocated credit, duplicate idempotency replay, atomic receipt creation and receipt-number uniqueness.
- Typecheck, build and lint pass.
