# Milestone 02 — BE-07: Fee Adjustments & Refunds

**Task:** STU-34  
**Status:** Implemented locally

## Scope and contracts

- `POST /v1/institutes/:instituteId/fee-agreements/:agreementId/adjustments` appends an obligation adjustment and optionally accepts a replacement schedule.
- `POST /v1/institutes/:instituteId/fee-agreements/:agreementId/installments/reschedule` supersedes the effective schedule and creates a reconciled replacement schedule.
- `GET /v1/institutes/:instituteId/fee-adjustments` and `GET /v1/institutes/:instituteId/fee-refunds` expose immutable history with `student_id`, `enrollment_id`, and `fee_agreement_id` filters scoped under RLS.
- `POST /v1/institutes/:instituteId/payments/:paymentId/refunds` records a partial/full external refund and allocation reversals.
- `POST /v1/institutes/:instituteId/payments/:paymentId/void` voids a pending/confirmed payment, reverses allocations and voids its effective receipt.
- `POST /v1/institutes/:instituteId/allocations/:allocationId/reverse` records an allocation correction.

All mutations use `fees.enabled`, active subscription and `student.fees.manage`; reads accept `student.fees.read` or `student.fees.manage`. RLS and enrollment/refund-branch authorization enforce tenant and branch isolation.

## Resolved decisions

- Adjustments are append-only obligation changes. Reversals use a new opposite-direction adjustment and cannot exceed the original unreversed amount. Refunds never reduce the fee obligation automatically.
- Adjustment and rescheduling transactions lock the fee agreement first, preserve superseded installments, and re-home effective allocations through reversal/allocation ledger entries. Replacement schedules must equal the effective obligation.
- Refund eligibility is limited to confirmed, non-voided payments. Remaining refundable amount is payment amount less prior refunds; refunds reverse oldest effective allocations first. Excess requests fail atomically.
- Payment voiding is distinct from refunding. It is allowed only before refunds, reverses allocations, records void metadata and voids the receipt without changing its immutable snapshot.
- Receipt correction is a void-and-re-record workflow; snapshots are never edited or reused.
- Enrollment cancellation remains independent of payment status and does not automatically refund, waive or delete history. Staff completes applicable settlement explicitly through adjustment/refund operations.
- Online refund processing and gateway integration are out of scope.

## Verification

Local Supabase replay and focused BE-07/BE-06 integration tests pass. No remote migration was applied.
