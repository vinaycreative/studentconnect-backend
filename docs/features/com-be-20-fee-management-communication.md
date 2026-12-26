# COM-BE-20 — Fee Management Communication

## Scope and implementation status

This task reuses the existing fee tables, payment allocation ledger, notification table, outbox, reminder occurrence ledger and communication settings. It does not add fee APIs or alter fee calculations.

| Financial operation | Existing mutation boundary | Event / reminder | Current recipient behavior | Idempotency |
|---|---|---|---|---|
| Fee agreement creation | Admission RPC creates agreement and installments atomically | No approved fee-agreement event; legacy `fee_agreement_available` notice remains | Existing linked student notice | Existing `fee_agreement:<agreement-id>` key |
| Payment recorded / pending payment confirmed | `record_student_fee_payment` / `confirm_student_fee_payment` transaction | `fees.payment_confirmed` | Existing linked student in-app notice | `fees.payment_confirmed:<payment-id>` outbox key; preserve `payment_confirmed:<payment-id>` notification key |
| Receipt issued | `private.issue_student_fee_receipt`, within record/confirm transaction | `fees.receipt_available` | Existing linked student in-app notice; authenticated fee agreement action | Receipt ID outbox identity; preserve `receipt_available:<receipt-id>` notification key |
| Adjustment applied | `record_student_fee_adjustment` transaction | `fees.adjustment_applied` | Existing linked student in-app notice | Adjustment ID outbox identity; preserve `fee_adjustment:<adjustment-id>` key |
| Refund recorded (the existing completed refund operation) | `record_student_fee_refund` transaction, including allocation reversals | `fees.refund_processed` | Existing linked student in-app notice | Refund ID outbox identity; preserve `fee_refund:<refund-id>` key |
| Upcoming or due today installment | COM-BE-10 reminder scheduler, configured `fee_upcoming.days_before` | `fees.installment_reminder_due` | Linked student in-app only | Reminder occurrence key from installment, schedule revision and configured offset |
| Overdue installment | COM-BE-10 reminder scheduler, configured `fee_overdue.days_after` | `fees.installment_reminder_due` | Linked student in-app only | Reminder occurrence key from installment, schedule revision and configured offset |

Payment, receipt, adjustment and refund outbox events are inserted by table triggers in the same database transaction as the financial row. Payloads contain only source metadata; immutable amount/payment facts remain in their originating records. The event handler retains the pre-existing in-app event keys and action data.

## Reminder behavior

Candidates are effective, non-superseded installments with remaining balance from the signed allocation/reversal ledger. A payment or allocation correction changes subsequent reminder balance resolution. Fully settled installments are excluded at candidate lookup and rechecked before the student notification is inserted. Rescheduling supersedes old installment rows, so their pending occurrences fail revalidation; replacement installments use their own IDs and revisions.

Fee offsets use institute-local calendar dates, including daylight-saving transitions. `days_before` supports zero (due today) and configured values through 90; `days_after` is bounded to 1–90 by COM-BE-04 settings. Existing settings cap each list at 10 distinct offsets. No default offset is created. Reminder occurrence insertion and `fees.installment_reminder_due` publication are atomic and unique per occurrence.

## Existing notifications and APIs

The overlapping direct triggers for payment, receipt, adjustment and refund notices are replaced by outbox triggers. Their notification event keys, text, recipient eligibility and fee agreement action are retained in the worker handler. Fee agreement availability and installment due-date-change notifications remain on their existing triggers because no corresponding approved outbox event exists. Existing fee and receipt APIs are unchanged. The existing receipt route stays tenant/branch authorized; no public receipt URL or new attachment is generated.

## Not implemented / limitations

- External fee event and reminder delivery is not connected to automated communication requests. If an external reminder channel is configured, the worker raises a visible processing error; it does not report delivery success.
- Guardian and financial staff communication is not implemented. There are no guardian in-app accounts, and no approved staff fee-alert event or responsible-staff targeting contract was found.
- Fee agreement confirmation, installment-settled, and installment-rescheduled event types are absent from the approved catalogue. No new event type was introduced.
- Payment confirmation, receipt, adjustment and refund use the existing generic in-app content; approved event templates are not rendered by this consumer.
- Quiet hours are enforced by the scheduler before queuing an occurrence. The event worker does not yet defer an already queued event if a delayed worker reaches a later quiet-hours window.
- No communication credits are charged because implemented delivery is in-app only. External allowance, consent, template approval and reservation behavior remains unverified.
- The local SQL migration and scheduler unit tests pass, but a full authorized fee workflow and real PostgreSQL rollback/concurrency integration suite remain outstanding. COM-BE-20 is therefore in progress, not complete.
