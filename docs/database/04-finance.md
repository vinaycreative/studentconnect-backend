# Finance Schema

**Version:** 1.0
**Status:** Approved schema implemented through BE-07 (local only)
**Tables:** 8
**Business requirements:** [Finance Domain](../domains/finance.md)
**Standards:** [Database Standards](./STANDARDS.md)

## Conventions

- All columns are NOT NULL unless marked nullable.
- `PK`: Primary key.
- `FK`: Foreign key.
- `UQ`: Unique constraint.
- Entity IDs use the approved UUID generation mechanism.
- `created_at` and `updated_at` default to `now()` where present.
- Tenant-owned relationships use composite tenant-aware foreign keys.
- Monetary amounts use `NUMERIC(14,2)`.
- Financial records preserve historical information.
- Status values use constrained TEXT.

## 1. student_fee_agreements

Original financial commitment associated with a student enrollment.

| Column             | Type          | Constraint / Default            |
| ------------------ | ------------- | ------------------------------- |
| id                 | UUID          | PK                              |
| institute_id       | UUID          | FK → institutes.id              |
| enrollment_id      | UUID          | FK → student_enrollments.id, UQ |
| currency           | TEXT          |                                 |
| base_amount        | NUMERIC(14,2) |                                 |
| discount_type      | TEXT          | Nullable                        |
| discount_value     | NUMERIC(14,2) | Default: 0                      |
| discount_amount    | NUMERIC(14,2) | Default: 0                      |
| scholarship_amount | NUMERIC(14,2) | Default: 0                      |
| additional_charges | JSONB         | Default: []                     |
| agreed_amount      | NUMERIC(14,2) |                                 |
| discount_reason    | TEXT          | Nullable                        |
| notes              | TEXT          | Nullable                        |
| agreed_by          | UUID          | FK → institute_members.id       |
| agreed_at          | TIMESTAMPTZ   | Default: now()                  |
| created_at         | TIMESTAMPTZ   |                                 |
| updated_at         | TIMESTAMPTZ   |                                 |

**Discount types:** `fixed`, `percentage`.

**Constraints:**

- UQ `(institute_id, id)`.
- Exactly one logical fee agreement per enrollment.
- Enrollment and responsible member must belong to the same institute.
- All monetary amounts must be nonnegative.
- Percentage discounts must remain between 0 and 100.
- Fixed discounts must not exceed the applicable discountable amount.
- The calculated agreed amount must not be negative.
- Zero-fee agreements are permitted.
- Currency must match the applicable institute financial configuration at agreement creation.
- Original pricing components must remain historically accurate.
- Subsequent financial changes use adjustment records.

### Additional charges

Illustrative JSONB structure:

```json
[
  {
    "name": "Study Materials",
    "amount": 1500.0
  },
  {
    "name": "Examination Fees",
    "amount": 500.0
  }
]
```

Validate charge names, amounts and decimal precision.

### Original agreement calculation

`agreed_amount = base_amount - discount_amount - scholarship_amount + additional_charges_total`

The agreed amount is an intentional financial snapshot.

Current course pricing must not modify existing agreements.

**Indexes:**

- `(institute_id, enrollment_id)`
- `(institute_id, agreed_at)`

## 2. student_fee_installments

Scheduled financial obligations associated with fee agreements.

| Column             | Type          | Constraint / Default           |
| ------------------ | ------------- | ------------------------------ |
| id                 | UUID          | PK                             |
| institute_id       | UUID          | FK → institutes.id             |
| fee_agreement_id   | UUID          | FK → student_fee_agreements.id |
| installment_number | INTEGER       |                                |
| name               | TEXT          | Nullable                       |
| amount             | NUMERIC(14,2) |                                |
| due_date           | DATE          |                                |
| superseded_at      | TIMESTAMPTZ   | Nullable                       |
| superseded_by      | UUID          | Nullable                       |
| reschedule_reason  | TEXT          | Nullable                       |
| created_by         | UUID          | FK → institute_members.id      |
| created_at         | TIMESTAMPTZ   |                                |
| updated_at         | TIMESTAMPTZ   |                                |

**Constraints:**

- UQ `(institute_id, id)`.
- Fee agreement and responsible member must belong to the same institute.
- `installment_number > 0`.
- `amount > 0`.
- Prevent duplicate installment numbers within the effective schedule.
- Superseded installments remain available for historical reporting.
- Superseding an installment requires an authorized rescheduling operation.
- Effective installment amounts must reconcile with the current fee obligation.
- Zero-fee agreements do not require installment records.

### Installment lifecycle

An installment is effective while `superseded_at` is null.

Payment status is derived rather than persisted:

- Unpaid.
- Partially paid.
- Paid.

Due status is calculated independently:

- Upcoming.
- Due today.
- Overdue.

Only installments with a remaining payable balance contribute to outstanding dues.

**Indexes:**

- `(institute_id, fee_agreement_id, due_date)`
- `(institute_id, due_date)` for effective installments.
- Partial UQ `(fee_agreement_id, installment_number)` WHERE `superseded_at IS NULL`.

**Pending clarification:** The previously approved `superseded_by` reference is ambiguous between the responsible member and replacement installment. Its meaning and foreign key must be finalized before migration implementation.

## 3. student_fee_payments

Externally collected student payments recorded by institute staff.

| Column                | Type          | Constraint / Default                |
| --------------------- | ------------- | ----------------------------------- |
| id                    | UUID          | PK                                  |
| institute_id          | UUID          | FK → institutes.id                  |
| fee_agreement_id      | UUID          | FK → student_fee_agreements.id      |
| branch_id             | UUID          | FK → institute_branches.id          |
| payment_code          | TEXT          |                                     |
| amount                | NUMERIC(14,2) |                                     |
| payment_method        | TEXT          |                                     |
| transaction_reference | TEXT          | Nullable                            |
| payment_date          | DATE          |                                     |
| payment_details       | JSONB         | Default: {}                         |
| notes                 | TEXT          | Nullable                            |
| status                | TEXT          |                                     |
| idempotency_key       | TEXT          | UQ within institute                 |
| recorded_by           | UUID          | FK → institute_members.id           |
| recorded_at           | TIMESTAMPTZ   | Default: now()                      |
| voided_by             | UUID          | Nullable, FK → institute_members.id |
| voided_at             | TIMESTAMPTZ   | Nullable                            |
| void_reason           | TEXT          | Nullable                            |

**Statuses:** `pending`, `recorded`, `failed`, `voided`.

**Proposed payment methods:**

- `cash`
- `upi`
- `bank_transfer`
- `cheque`
- `card`
- `other`

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, payment_code)`.
- UQ `(institute_id, idempotency_key)`.
- `amount > 0`.
- All related entities must belong to the same institute.
- Each payment belongs to exactly one fee agreement.
- Currency is inherited from the fee agreement.
- Pending, failed and voided payments do not contribute to confirmed collections.
- Voided payments require actor, timestamp and reason.
- Confirmed amounts must not be silently overwritten.
- Voiding must reconcile existing allocations, refunds and receipts.
- Retain the original collection branch after student transfers.
- Repeated requests using the same idempotency key must not create duplicate payments.

### Payment details

Use validated JSONB for payment-method-specific information.

Examples:

- Cheque number and bank name.
- UPI transaction reference metadata.
- Bank transfer details.

Do not store card credentials, banking passwords or other payment secrets.

**Indexes:**

- `(institute_id, fee_agreement_id, payment_date)`
- `(institute_id, branch_id, payment_date)`
- `(institute_id, status, payment_date)`
- `(institute_id, transaction_reference)`
- `(institute_id, recorded_at)`

StudentConnect records payments only. Student payment processing and gateway integration are outside the approved scope.

## 4. student_fee_payment_allocations

Allocation and reversal entries connecting payments to installment obligations.

| Column                 | Type          | Constraint / Default                              |
| ---------------------- | ------------- | ------------------------------------------------- |
| id                     | UUID          | PK                                                |
| institute_id           | UUID          | FK → institutes.id                                |
| fee_agreement_id       | UUID          | FK → student_fee_agreements.id                    |
| payment_id             | UUID          | FK → student_fee_payments.id                      |
| installment_id         | UUID          | FK → student_fee_installments.id                  |
| amount                 | NUMERIC(14,2) |                                                   |
| entry_type             | TEXT          |                                                   |
| reverses_allocation_id | UUID          | Nullable, FK → student_fee_payment_allocations.id |
| refund_id              | UUID          | Nullable, FK → student_fee_refunds.id             |
| reason                 | TEXT          | Nullable                                          |
| allocated_by           | UUID          | FK → institute_members.id                         |
| created_at             | TIMESTAMPTZ   |                                                   |

**Entry types:** `allocation`, `reversal`.

**Constraints:**

- UQ `(institute_id, id)`.
- `amount > 0`.
- Payment and installment must belong to the same fee agreement and institute.
- Only confirmed payments may establish valid allocations.
- Allocation entries must not contain `reverses_allocation_id`.
- Reversal entries require `reverses_allocation_id`.
- Reversal must reference an original allocation entry, not another reversal.
- Reversal must match the original payment, installment and fee agreement.
- Cumulative reversal amounts cannot exceed the original allocation amount.
- Refund-related reversals must reference a refund belonging to the applicable payment.
- Effective allocations cannot exceed available confirmed payment amounts.
- Effective installment allocations cannot exceed the applicable installment obligation.
- Allocation entries are append-only.

### Allocation behavior

- Allocate to the oldest outstanding installments by default.
- Support explicitly authorized alternative allocation.
- Unallocated amounts remain associated with the same fee agreement.
- Preserve original entries when correcting allocations.
- Use reversal entries to release previously allocated amounts.

### Effective allocation

`net_allocation = total_allocation_entries - total_reversal_entries`

**Indexes:**

- `(institute_id, fee_agreement_id)`
- `(institute_id, payment_id)`
- `(institute_id, installment_id)`
- `(institute_id, reverses_allocation_id)`
- `(institute_id, refund_id)`

## 5. student_fee_adjustments

Financial obligation changes without modifying the original fee agreement.

| Column                 | Type          | Constraint / Default                      |
| ---------------------- | ------------- | ----------------------------------------- |
| id                     | UUID          | PK                                        |
| institute_id           | UUID          | FK → institutes.id                        |
| fee_agreement_id       | UUID          | FK → student_fee_agreements.id            |
| adjustment_type        | TEXT          |                                           |
| direction              | TEXT          |                                           |
| amount                 | NUMERIC(14,2) |                                           |
| reason                 | TEXT          |                                           |
| reverses_adjustment_id | UUID          | Nullable, FK → student_fee_adjustments.id |
| effective_date         | DATE          |                                           |
| idempotency_key        | TEXT          | UQ within institute                       |
| created_by             | UUID          | FK → institute_members.id                 |
| created_at             | TIMESTAMPTZ   |                                           |

**Directions:** `increase`, `decrease`.

**Proposed adjustment types:**

- `additional_charge`
- `discount`
- `scholarship`
- `concession`
- `correction`
- `other`

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, idempotency_key)`.
- `amount > 0`.
- Fee agreement and responsible member must belong to the same institute.
- Adjustment reason is mandatory.
- Effective financial obligation must not become negative.
- Reversal must reference an adjustment belonging to the same agreement.
- Reversal direction must oppose the original adjustment direction.
- Cumulative reversal amounts cannot exceed the original adjustment.
- Preserve adjustment records as append-only financial history.
- Adjustments affecting installment obligations must reconcile the effective installment schedule atomically.

**Indexes:**

- `(institute_id, fee_agreement_id, effective_date)`
- `(institute_id, reverses_adjustment_id)`
- `(institute_id, created_at)`

Adjustments change financial obligations, not actual cash collections.

## 6. student_fee_refunds

Actual money returned against previously confirmed payments.

| Column                | Type          | Constraint / Default           |
| --------------------- | ------------- | ------------------------------ |
| id                    | UUID          | PK                             |
| institute_id          | UUID          | FK → institutes.id             |
| fee_agreement_id      | UUID          | FK → student_fee_agreements.id |
| payment_id            | UUID          | FK → student_fee_payments.id   |
| branch_id             | UUID          | FK → institute_branches.id     |
| refund_code           | TEXT          |                                |
| amount                | NUMERIC(14,2) |                                |
| refund_method         | TEXT          |                                |
| transaction_reference | TEXT          | Nullable                       |
| refund_date           | DATE          |                                |
| reason                | TEXT          |                                |
| idempotency_key       | TEXT          | UQ within institute            |
| recorded_by           | UUID          | FK → institute_members.id      |
| created_at            | TIMESTAMPTZ   |                                |

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, refund_code)`.
- UQ `(institute_id, idempotency_key)`.
- `amount > 0`.
- All related entities must belong to the same institute.
- Original payment must belong to the specified fee agreement.
- Refund currency is inherited from the fee agreement.
- Refunds require an eligible confirmed payment.
- Cumulative refunds cannot exceed the original refundable payment amount.
- Refund reason is mandatory.
- Affected installment allocations must be reversed where necessary.
- Preserve original payment and refund history.
- Refund operations must execute atomically with applicable allocation reversals.

**Indexes:**

- `(institute_id, payment_id)`
- `(institute_id, fee_agreement_id, refund_date)`
- `(institute_id, branch_id, refund_date)`
- `(institute_id, transaction_reference)`

Refunds reduce net collections but do not automatically reduce financial obligations.

Refund correction and voiding mechanisms remain pending. Do not implement destructive refund edits as a substitute.

## 7. student_fee_receipts

Historically accurate payment receipt records and generated document references.

| Column         | Type        | Constraint / Default           |
| -------------- | ----------- | ------------------------------ |
| id             | UUID        | PK                             |
| institute_id   | UUID        | FK → institutes.id             |
| payment_id     | UUID        | FK → student_fee_payments.id   |
| receipt_number | TEXT        |                                |
| receipt_data   | JSONB       |                                |
| file_id        | UUID        | Nullable, FK → shared_files.id |
| issued_by      | UUID        | FK → institute_members.id      |
| issued_at      | TIMESTAMPTZ | Default: now()                 |
| voided_at      | TIMESTAMPTZ | Nullable                       |
| void_reason    | TEXT        | Nullable                       |
| created_at     | TIMESTAMPTZ |                                |

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, receipt_number)`.
- Payment, issuing member and optional file must belong to the same institute.
- Receipt issuance requires a confirmed payment.
- Allow at most one effective receipt per payment.
- Receipt numbers must not be reused after voiding.
- Voided receipts require a reason.
- Preserve issued receipt snapshots.
- Generated receipt files must remain private.
- Reprinting must not create another financial transaction.

### Receipt snapshot

`receipt_data` may include:

- Institute identity and branding.
- Applicable branch information.
- Student name and student code.
- Enrollment and course information.
- Payment amount and method.
- Currency and transaction date.
- Applicable fee information at issuance.

The snapshot preserves the information displayed on the original receipt.

Subsequent profile, branding or course changes must not silently alter historical receipts.

**Indexes:**

- `(institute_id, payment_id)`
- `(institute_id, issued_at)`
- `(institute_id, file_id)`
- Partial UQ `(payment_id)` WHERE `voided_at IS NULL`.

Document generation may occur asynchronously after receipt metadata is committed.

## 8. institute_expenses

Lightweight institute operational expense records.

| Column                | Type          | Constraint / Default                 |
| --------------------- | ------------- | ------------------------------------ |
| id                    | UUID          | PK                                   |
| institute_id          | UUID          | FK → institutes.id                   |
| branch_id             | UUID          | Nullable, FK → institute_branches.id |
| expense_code          | TEXT          |                                      |
| category              | TEXT          |                                      |
| title                 | TEXT          |                                      |
| description           | TEXT          | Nullable                             |
| amount                | NUMERIC(14,2) |                                      |
| expense_date          | DATE          |                                      |
| payment_method        | TEXT          |                                      |
| paid_to               | TEXT          | Nullable                             |
| transaction_reference | TEXT          | Nullable                             |
| file_id               | UUID          | Nullable, FK → shared_files.id       |
| idempotency_key       | TEXT          | UQ within institute                  |
| recorded_by           | UUID          | FK → institute_members.id            |
| created_at            | TIMESTAMPTZ   |                                      |
| updated_at            | TIMESTAMPTZ   |                                      |
| voided_at             | TIMESTAMPTZ   | Nullable                             |
| voided_by             | UUID          | Nullable, FK → institute_members.id  |
| void_reason           | TEXT          | Nullable                             |

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, expense_code)`.
- UQ `(institute_id, idempotency_key)`.
- `amount > 0`.
- All tenant-owned references must belong to the same institute.
- Null branch represents an institute-wide expense.
- Supporting files must remain private.
- Voiding requires actor, timestamp and reason.
- Exclude voided expenses from effective expense reports.
- Preserve financial correction history.
- Do not duplicate future payroll expenses.

**Proposed categories:**

- `rent`
- `utilities`
- `salary`
- `maintenance`
- `office_supplies`
- `marketing`
- `academic_materials`
- `other`

**Indexes:**

- `(institute_id, expense_date)`
- `(institute_id, branch_id, expense_date)`
- `(institute_id, category, expense_date)`
- `(institute_id, file_id)`

The expense entity does not represent a complete accounting ledger.

## 9. Financial Calculations

Calculate balances from authoritative financial records.

| Metric                     | Calculation                                     |
| -------------------------- | ----------------------------------------------- |
| Original fee               | Agreement agreed amount                         |
| Total increases            | Sum of applicable increase adjustments          |
| Total reductions           | Sum of applicable decrease adjustments          |
| Effective fee              | Original fee + increases − reductions           |
| Gross collections          | Sum of recorded, non-voided payments            |
| Total refunds              | Sum of valid refunds                            |
| Net collections            | Gross collections − refunds                     |
| Outstanding balance        | MAX(0, effective fee − net collections)         |
| Excess credit              | MAX(0, net collections − effective fee)         |
| Net installment allocation | Allocations − reversals                         |
| Installment balance        | Installment amount − net installment allocation |
| Unallocated collection     | Net collections − effective net allocations     |

Adjustment reversals contribute through their opposite direction. Do not subtract the original adjustment twice.

### Due calculations

- Upcoming dues: outstanding effective installments with future due dates.
- Due today: outstanding effective installments due on the current institute-local date.
- Overdue dues: outstanding effective installments with past due dates.
- Superseded installments must not contribute to current dues.

Unallocated collections must be reconciled or accounted for consistently before presenting outstanding installment balances.

Do not independently persist calculated balances, collection totals or payment statuses as authoritative data.

## 10. Relationship Summary

| Parent                   | Child                           | Cardinality    |
| ------------------------ | ------------------------------- | -------------- |
| student_enrollments      | student_fee_agreements          | 1:1            |
| student_fee_agreements   | student_fee_installments        | 1:N            |
| student_fee_agreements   | student_fee_payments            | 1:N            |
| student_fee_agreements   | student_fee_adjustments         | 1:N            |
| student_fee_agreements   | student_fee_refunds             | 1:N            |
| student_fee_payments     | student_fee_payment_allocations | 1:N            |
| student_fee_installments | student_fee_payment_allocations | 1:N            |
| student_fee_payments     | student_fee_refunds             | 1:N            |
| student_fee_refunds      | student_fee_payment_allocations | 1:N, optional  |
| student_fee_payments     | student_fee_receipts            | 1:N historical |
| institutes               | institute_expenses              | 1:N            |
| institute_branches       | institute_expenses              | 1:N, optional  |
| shared_files             | student_fee_receipts            | 1:N, optional  |
| shared_files             | institute_expenses              | 1:N, optional  |

Payment and installment relationships form a many-to-many association through allocation entries.

Student, course and enrollment details must be derived through the fee agreement rather than duplicated across every financial transaction.

## 11. Transactional Invariants

### Admission and agreement creation

Atomically establish:

- Student enrollment.
- Original fee agreement.
- Applicable installment schedule.
- Required historical pricing snapshot.
- Relevant audit records and business events.

Initial payment is optional.

### Payment recording

- Validate agreement, collection branch and responsible actor.
- Lock the applicable fee agreement.
- Validate request idempotency.
- Record the payment.
- Establish applicable installment allocations.
- Create receipt metadata for confirmed payments.
- Record applicable audit and outbox events.
- Commit related financial records atomically.

Generate receipt documents and send notifications after transaction completion.

### Payment confirmation

- Validate the current payment status.
- Confirm eligible pending payments.
- Establish applicable allocations and receipt records.
- Prevent duplicate confirmation effects.

### Payment voiding

- Validate authorization and void eligibility.
- Lock the affected fee agreement and payment.
- Reconcile existing refunds.
- Reverse applicable allocations.
- Void the effective receipt.
- Record the payment void information.
- Preserve audit history.

Do not allow voiding to produce negative collections or inconsistent refund records.

### Fee adjustment

- Lock the applicable fee agreement.
- Validate the resulting financial obligation.
- Append the adjustment record.
- Reconcile the effective installment schedule.
- Preserve existing collections.
- Record relevant audit and business events.

### Installment rescheduling

- Lock the applicable fee agreement.
- Preserve previous installment records.
- Supersede affected installments.
- Create replacement obligations.
- Reverse or reallocate affected payments as required.
- Reconcile the effective schedule with the current financial obligation.
- Preserve historical paid amounts and allocation records.

### Refund recording

- Lock the applicable fee agreement and original payment.
- Validate the remaining refundable amount.
- Record the refund.
- Reverse affected allocations.
- Reconcile available credit and outstanding balances.
- Record applicable audit and business events.

Refunding money must not automatically modify the agreed financial obligation.

### Expense correction

- Require appropriate authorization.
- Preserve the original expense record.
- Void incorrect records with an explicit reason.
- Create replacement records where required.
- Prevent duplicate reporting.

## 12. Concurrency and Idempotency

- Use the fee agreement as the common transaction-locking boundary for related financial operations.
- Apply consistent lock ordering across payments, allocations, adjustments and refunds.
- Validate financial totals within the same database transaction.
- Prevent concurrent operations from exceeding refundable or allocatable amounts.
- Require database-backed idempotency for financial creation operations.
- Reject reuse of an idempotency key with incompatible request data.
- Preserve successful transaction outcomes when requests are retried.
- Do not use independent sequential database requests as a substitute for atomic transactions.

Exact idempotency request matching and storage mechanisms require implementation approval.

## 13. Tenant and Branch Isolation

All eight tables are tenant-owned.

- Enforce tenant-aware composite foreign keys.
- Apply applicable RLS policies.
- Financial access requires appropriate institute membership and permissions.
- Branch-restricted members must not access unauthorized financial records.
- Student Portal users may access only their authorized fee agreements, installment information, payments and receipts.
- Students cannot directly modify financial records.
- Historical financial reports must preserve original collection and refund branch references.
- Institute-wide expenses require applicable institute-level authorization.
- Private financial documents require resource-level file authorization.

Subscription billing records must remain independent of student finance.

## 14. Migration Dependency Order

Requires:

- Foundation schema.
- Academic structure schema.
- Student lifecycle schema.
- Shared file infrastructure.

Within this domain:

1. `student_fee_agreements`
2. `student_fee_installments`
3. `student_fee_payments`
4. `student_fee_adjustments`
5. `student_fee_refunds`
6. `student_fee_payment_allocations`
7. `student_fee_receipts`
8. `institute_expenses`

Self-referencing constraints may be established during table creation or through staged constraint creation.

Apply required foreign keys, uniqueness constraints, indexes and RLS policies.

## 15. Pending Implementation Decisions

- Final payment method and adjustment type values. **Resolved for BE-07:** existing payment/refund methods and the six adjustment types listed above are enforced by database and Zod validation.
- Financial rounding and discount calculation rules.
- Fee agreement currency changes and historical currency handling.
- Expense currency preservation if institute currency changes.
- Exact installment numbering and rescheduling behavior. **Resolved for BE-07:** replacement schedules use request order, supersede effective rows, and preserve/re-home effective allocations through append-only entries.
- Meaning and foreign key of `superseded_by`.
- Unallocated credit handling in overdue calculations.
- Refund correction and reversal lifecycle. **Resolved for BE-07:** refunds are immutable; payment corrections use allocation reversals and void-and-re-record.
- Payment voiding when refunds already exist. **Resolved for BE-07:** a payment with any refund is not voidable.
- Receipt numbering and reissuance policies. **Resolved for BE-07:** receipt snapshots are immutable; corrections use a new payment and receipt number.
- Receipt voiding actor and audit requirements. **Resolved for BE-07:** the managing member and explicit void reason are recorded in the payment; receipt void metadata is retained.
- Enrollment cancellation and financial settlement rules. **Resolved for BE-07:** cancellation is financially independent; settlement is explicit through adjustment/refund operations.
- Financial taxation requirements.
- Expense category and correction policies. **Resolved for BE-08:** eight approved categories, void-and-replace corrections, immutable original history and void-excluded reports.
- Exact financial permission mappings. **Resolved for BE-08:** `finance.expenses.read` and `finance.expenses.manage`, granted to administrator and accountant roles.
- Expense numbering, institute-wide visibility and supporting-document rules. **Resolved for BE-08:** transactional `EXP-YYYY-######` numbering, owner/all-branch access for institute-wide rows, branch-scoped access otherwise, and private available same-tenant `shared_files` only.
- Transaction locking and idempotency implementation.
- Historical financial document retention.

The idempotency columns consolidate the approved final architecture review. BE-07 implements tenant-scoped idempotency with incompatible-key rejection and transactional replay for adjustment and refund creation.
