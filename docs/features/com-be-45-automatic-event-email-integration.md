# COM-BE-45 — Automatic Business Event Email Integration (superseded by COM-BE-45A)

- **Status:** Blocked; investigation and eligibility matrix complete, no runtime changes
- **Branch:** `feat/com-be-45-automatic-event-email`
- **Scope:** Backend event and reminder email orchestration only; real dispatch remains disabled

> Historical COM-BE-45 audit. COM-BE-45A records the approved event-level opt-in and implements the first supported event, `fees.installment_reminder_due`. The remaining matrix rows below stay blocked or unsupported.

## Findings

COM-BE-44 reconciliation is implemented and locally verified as documented in its feature record. It settles or releases a managed Resend reservation from durable attempt/webhook evidence, but it does not add automatic request creation. COM-BE-43A claim and execution remain expressly scoped to immediate `individual` and `bulk` requests.

The existing event handlers (`service_handle_student_lifecycle_notification`, `service_handle_fee_communication_event`, and `service_handle_academic_communication_event`) perform in-app work in PostgreSQL. They do not prepare email requests or delivery rows. The fee and exam reminder scheduler publishes the existing event and occurrence identity, and the handlers currently return only `in_app` as eligible. The generic recipient resolver reports external eligibility as suppressed. `evaluateCommunicationEligibility()` ends every non-`in_app` path with `EXTERNAL_POLICY_PENDING` after policy, contact, preference and consent checks.

The current system email catalog has active baseline templates for `student.admission_confirmed`, `fees.installment_reminder_due`, `fees.payment_confirmed`, `attendance.absence_finalized`, `academic.holiday_changed`, `exam.scheduled`, `exam.approaching`, and `exam.results_published`. Their existence does not make those events email eligible: no automatic request/recipient orchestration exists, all institute external channels default off, and no event handler currently connects event-time context to template rendering, request persistence, pricing/reservation, and worker revalidation.

The current worker and execution resolver both reject automatic request types: the claim RPC admits only `individual`/`bulk`, and execution requires those same request types. This is an intentional COM-BE-43A scope fence. Merely changing `EXTERNAL_POLICY_PENDING` or the recipient resolver would not create safe deliveries and could expose an unreserved or context-free record to later code.

## Event eligibility matrix

“Blocked” means the event is implemented for its existing in-app/operational purpose but automatic email is not currently supported. “Unsupported” means there is no institute business-event email consumer in this task's scope. No event is classified as eligible for automatic managed email in the current implementation.

| Actual event keys | Existing behavior | Automatic email status | Evidence / blocker |
|---|---|---|---|
| `enquiry.created`, `enquiry.assigned`, `enquiry.follow_up_due` | In-app lifecycle notices | Blocked | No email request lifecycle; follow-up reminder's current contract is in-app. Website privacy acknowledgment is not channel consent. |
| `student.admission_confirmed`, `student.batch_assignment_changed` | In-app lifecycle notices | Blocked | `student.admission_confirmed` has a baseline email template, but event handler does not render or persist email delivery context. |
| `fees.installment_reminder_due` | Fee reminder occurrence + in-app notice | Blocked | Active baseline email template exists; reminder revalidation and occurrence handling emit in-app only; no email request or reservation. |
| `fees.agreement_available`, `fees.installment_due_date_changed`, `fees.payment_confirmed`, `fees.receipt_available`, `fees.adjustment_applied`, `fees.refund_processed` | In-app fee notices where applicable | Blocked | `fees.payment_confirmed` has a baseline email template; others lack a complete email mapping/context. No automatic request lifecycle. |
| `attendance.absence_finalized`, `attendance.corrected` | In-app attendance notices | Blocked | Only absence has a baseline email template; guardian and student event context is not wired to external delivery. |
| `academic.lecture_rescheduled`, `academic.lecture_cancelled`, `academic.holiday_changed`, `academic.material_published`, `academic.assignment_published`, `academic.assignment_approaching`, `academic.assignment_deadline_changed`, `academic.assignment_evaluated` | In-app notices and assignment reminder handling | Blocked | `academic.holiday_changed` has a baseline email template. Remaining event-specific variables and approved mappings are incomplete; no external delivery context. |
| `exam.scheduled`, `exam.approaching`, `exam.schedule_changed`, `exam.cancelled`, `exam.results_published`, `exam.results_corrected`, `ranking.published`, `reward.status_changed` | In-app exam/ranking/reward notices and exam reminder handling | Blocked | Baseline email templates exist only for scheduled, approaching and results published. No automatic request lifecycle or event-time external revalidation. |
| `announcement.published` | Existing announcement publication and recipient snapshot | Blocked | Announcement delivery has its own request/audience flow; no approved managed Resend automatic event integration is connected here. |
| `student.enrollment_created`, `academic.lecture_published` | No registered institute communication handler | Unsupported | Catalog keys exist, but the communication handler registry does not consume these event types. |
| `website.publication_changed`, `communication.delivery_terminal_failure`, `communication.credits_low`, `communication.credits_depleted`, `communication.purchase_confirmed`, `communication.manual_credit_adjusted`, `communication.provider_config_status_changed`, `subscription.trial_started`, `subscription.expiring`, `subscription.expired`, `subscription.renewed` | Owner/operational in-app notices for implemented consumers | Blocked | Owner/operational events do not have a complete automatic email mapping and current destination/consent contract. |
| `auth.activation_requested`, `auth.password_reset_requested`, `auth.member_invitation_issued`, `auth.student_activation_issued` | Independent authentication/invitation paths | Unsupported by this integration | Authentication email is intentionally independent of institute communication policy, credits and managed event delivery. |
| `communication.request_submitted`, `communication.delivery_accounting_reconcile`, `platform.communication.provider_event_received`, `platform.communication.credit_payment_event_received`, `platform.subscription.trial_started`, `platform.subscription.expiring`, `platform.subscription.expired`, `platform.subscription.payment_confirmed` | Request/accounting/platform operational consumers | Unsupported by this institute business-event email integration | Distinct manual/accounting/platform contracts; no institute business recipient/event email mapping. |

## Why no runtime change was made

Safe integration needs one durable, idempotent handoff that carries event and recipient identity into the existing request/recipient/delivery schema, along with the rendered template snapshot. That handoff must also connect the existing COM-BE-42 reservation path and extend both COM-BE-43A claim SQL and execution-time revalidation to a narrowly enumerated automatic request class. Current outbox handlers are atomic SQL consumers while template resolution, delivery generation and accounting reservation are TypeScript services; there is no existing transaction-safe orchestration boundary joining them. Creating one without either a narrow approved RPC contract or an explicit durable continuation/recovery rule would risk marking an event processed before email preparation is durable.

DEC-2026-071 explicitly keeps automatic external eligibility fail-closed. COM-BE-45 asks to narrow it only where policy is already approved and fully implemented, but current decisions and code do not define an event-specific automatic email approval set or a durable event-to-delivery transaction/recovery contract. This record therefore does not override the fail-closed decision or broaden worker claims.

## Verification evidence

- Reviewed the outbox event catalog and handler registration, COM-BE-30 reminder flow, COM-BE-33 template catalog, COM-BE-37 safeguards, COM-BE-42 accounting integration, COM-BE-43A scoped claims, and COM-BE-44 reconciliation.
- Confirmed by code inspection that external eligibility returns `EXTERNAL_POLICY_PENDING` after consent checks, and that managed claim/execution require an immediate manual individual/bulk request plus a valid reservation.
- Targeted `communication-settings.unit` and `communication-email-preparation.unit`: **2 files / 37 tests passed**.
- `npm run lint`, `npm run typecheck`, and `npm run build`: passed.
- Full `npm test`: **92/134 files passed; 42 failed; 419/474 tests passed; 54 failed; 1 skipped**. Failures include the COM-BE-30 fee reminder expectation and existing integration setup conflicts returning HTTP 409, plus communication request/delivery fixture failures. This is consistent with the documented COM-BE-44 baseline pattern (the current run had one more passing and one fewer failing test); no failure was introduced by runtime changes because this task made none.
- No migration verification was applicable because no migration was added. No authenticated external delivery workflow was run; real dispatch remains disabled.
- No migration, runtime change, database reset, provider request, email, purchase or financial mutation was performed.
- No automatic email workflow is claimed as verified. Existing behavior remains as in its prior COM-BE feature records.

## Handoff

- **Readiness:** PARTIAL / BLOCKED for COM-BE-46; automatic event email delivery is not ready for release.
- **Next action:** Obtain or record the explicit event-level automatic email policy and choose the durable event-to-request recovery contract. Then implement a first bounded subset (recommended: `fees.installment_reminder_due`) with eligibility, reservation, idempotency, claim and reconciliation tests before adding other event keys.
