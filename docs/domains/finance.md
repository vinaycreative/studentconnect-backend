# Finance Domain

**Version:** 1.0
**Status:** Approved business requirements
**Database:** `../database/04-finance.md`

## Purpose

Manage student fee agreements, installments, collections, payment allocations, financial adjustments, refunds, receipts and institute expenses.

## 1. Financial Boundaries

- Each institute independently manages its student finances.
- Every enrollment has one logical fee agreement.
- A student participating in multiple courses has independent financial obligations for each enrollment.
- StudentConnect records payments collected externally by institutes.
- StudentConnect does not process student payments or provide payment gateway integration.
- SaaS subscription billing is independent of institute finance.
- Institute finance is not a full accounting or bookkeeping system.

## 2. Fee Agreements

A fee agreement represents the financial commitment established for a student's enrollment.

- Use the applicable course or branch price as the reference amount.
- Authorized staff may negotiate individual student fees.
- Support fixed and percentage-based discounts.
- Support scholarships and additional charges.
- Preserve the original agreed amount, pricing components and agreement details.
- Support zero-fee enrollments.
- Admission does not require initial payment.
- Subsequent course price changes must not modify existing agreements.
- Changes to an established financial obligation require explicit financial adjustments.

The original fee agreement remains the authoritative historical record of the initial financial commitment.

## 3. Installments

- Support full payment and customized installment schedules.
- Authorized staff may configure installment amounts and due dates.
- Installment schedules belong to individual fee agreements.
- Installment amounts must reconcile with the effective financial obligation.
- Support partial installment payments.
- Support installment rescheduling.
- Preserve superseded installment history.
- Rescheduling must preserve previously recorded collections and reconcile affected allocations.

Installment payment status is derived from effective payment allocations and due dates.

An unpaid installment is overdue only after its applicable due date has passed.

Reception lecture eligibility consults the fee agreement for the selected course enrollment only when the institute's `fees.enabled` feature is active. It reuses effective non-superseded installments and the existing signed payment-allocation ledger; balances are not recomputed from a parallel finance model. Only installment due dates earlier than the current UTC calendar date count as overdue. A past-due outstanding balance is a soft attendance restriction: an authorized receptionist may approve or deny attendance for that one lecture with a required reason. The transaction snapshots the outstanding installment details and actor for both decisions. Approval does not alter the agreement, installment, allocation or due date, and the next lecture scan evaluates the then-current ledger again. Institute subscription and academic entitlement checks are independent hard gates.

## 4. Payment Recording

Institutes may record payments collected through:

- Cash.
- UPI.
- Bank transfer.
- Cheque.
- Debit or credit card.
- Other approved payment methods.

Each payment records its amount, method, date, applicable fee agreement and collection branch.

- Support partial, full and advance payments.
- One payment record belongs to one fee agreement.
- Payments covering multiple enrollments must be recorded against their respective agreements.
- Preserve external transaction references where available.
- Pending or failed payments must not count as confirmed collections.
- Prevent duplicate payment recording caused by repeated requests.
- Confirmed financial records must not be silently overwritten or deleted.

The payment date and system recording time serve different purposes.

## 5. Payment Allocations

Payment allocation determines how collected money satisfies installment obligations.

- A payment may cover multiple installments.
- An installment may receive multiple payments.
- Allocate payments to the oldest outstanding installments by default.
- Authorized staff may explicitly change allocation preferences.
- Allocation cannot exceed the available confirmed payment amount.
- Allocations must remain within the same fee agreement.
- Excess collections remain as available credit against that agreement.
- Credit must not automatically transfer to another enrollment or institute.
- Allocation corrections must preserve original entries through reversals.

Payment collection and installment allocation represent independent financial responsibilities.

## 6. Fee Adjustments

Fee adjustments modify an existing financial obligation without rewriting the original agreement.

Support authorized:

- Additional charges.
- Fee reductions.
- Additional discounts or concessions.
- Scholarship adjustments.
- Correction of previous adjustments.

Every adjustment requires an amount, direction, reason and responsible actor.

Adjustments affecting installment obligations must reconcile the effective installment schedule atomically.

A fee reduction does not represent money returned to a student.

## 7. Refunds and Payment Corrections

A refund represents money actually returned to a student or payer.

- Refunds must reference an original confirmed payment.
- Support partial and full refunds.
- Record the refund amount, method, date, reason and responsible actor.
- Refunds cannot exceed the remaining refundable payment amount.
- Reverse affected installment allocations where necessary.
- Preserve original payment and refund history.
- Payment voiding is distinct from refunding money.
- Payment corrections must not leave inconsistent allocations or balances.

A refund does not automatically reduce the agreed fee obligation. Any corresponding fee concession requires a separate adjustment.

## 8. Financial Receipts

- Generate branded receipts for confirmed payments.
- Assign unique institute-level receipt numbers.
- Preserve issued receipt information as a historical snapshot.
- Include relevant student, institute, enrollment and payment information.
- Support receipt viewing,
