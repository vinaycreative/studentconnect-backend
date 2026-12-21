# SP-BE-09 — Student Fees, Installments & Receipts

## API contract

All routes require a Student Portal token, authorized active institute context, eligible subscription, and `fees.enabled`:

- `GET /v1/student/institutes/:instituteId/fee-summary`
- `GET /v1/student/institutes/:instituteId/fee-agreements[?limit=50&offset=0]`
- `GET /v1/student/institutes/:instituteId/fee-agreements/:agreementId`
- `GET /v1/student/institutes/:instituteId/installments`
- `GET /v1/student/institutes/:instituteId/payments`
- `GET /v1/student/institutes/:instituteId/receipts[?limit=50&offset=0]`
- `GET /v1/student/institutes/:instituteId/receipts/:receiptId`
- `GET /v1/student/institutes/:instituteId/adjustments`
- `GET /v1/student/institutes/:instituteId/refunds`

Student identity always comes from `req.studentInstituteContext.studentId`. All fee agreements are resolved by joining their enrollment to that student and selected institute. Agreement, payment, refund and receipt identifiers are checked against this owned record set; clients cannot supply a student ID.

## Reconciliation and projection

Agreement totals use the existing `fees.repository` financial-state calculation. Recorded payments and refunds determine net collections. Append-only adjustment direction determines effective obligation. Allocation and reversal entries determine installment balances. Pending, failed and voided payments do not reduce balances. Existing due-date rules and superseded installment history are preserved.

Student projections include course/enrollment identity, fee amounts, discounts, scholarship, additional-charge name/amount, safe payment method and allocation information, receipt status, adjustment type/direction, and refund method/date. They omit staff notes, reasons, transaction references, payment-detail credentials, actor IDs, audit fields, and receipt storage IDs. Receipt snapshots are allowlisted before response.

The repository has no authenticated receipt file download or signed-URL service. The student APIs provide receipt number, status, payment data and safe snapshot content; they do not expose public URLs.

## Verification

The local Supabase integration test covers two course agreements, discounts/scholarships/additional charges, partial payment, adjustment, refund, overdue and upcoming installments, allocation reversals, receipt cancellation and snapshot access. It also checks disabled fees entitlement, restricted membership, cross-student and cross-institute rejection, and omission of sensitive payment/staff fields.
