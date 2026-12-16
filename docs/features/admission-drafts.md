# Milestone 02 — BE-11: Admission Draft Management

**Task:** BE-11 (Workflow & Usability Refinement)
**Status:** Implemented locally
**Branch:** `feat/complete-admission-api-contract`

## Contract

Authenticated, subscription-gated institute members use:

- `POST /v1/institutes/:instituteId/admission-drafts` — save a new incomplete or partial admission draft (`entry_type`: `direct` | `enquiry` | `existing_student`, `current_step`: `1..3`, optional `idempotency_key` for auto-save deduplication). Requires `academic.enabled`, `fees.enabled`, active subscription, and `student.enrollments.manage`.
- `GET /v1/institutes/:instituteId/admission-drafts` — list authorized drafts with `search`, `status`, `entry_type`, `branch_id`, `course_id`, `session_id`, `enquiry_id`, `student_id`, `current_step`, `created_by`, and bounded `limit`/`offset` pagination. Requires `student.enrollments.read` or `student.enrollments.manage`.
- `GET /v1/institutes/:instituteId/admission-drafts/:draftId` — retrieve an individual draft with hydrated references and `live_status` (`current_base_amount`, `observed_base_amount`, `price_changed`, `course_active`, `branch_active`, `batch_assignable`).
- `PATCH /v1/institutes/:instituteId/admission-drafts/:draftId` — manual or automatic draft update with optimistic concurrency (`expected_revision` -> `409 DRAFT_REVISION_CONFLICT`), reference validation, and non-sensitive intended payment capture.
- `POST /v1/institutes/:instituteId/admission-drafts/:draftId/discard` — transition an active draft to `discarded` (`expected_revision` supported).
- `POST /v1/institutes/:instituteId/admission-drafts/:draftId/complete` — validate the full BE-10 admission contract, detect course/branch pricing drift (`409 ADMISSION_PRICE_CHANGED` unless `confirm_price_change: true`), atomically execute `create_student_admission`, transition the draft to `completed` with `completed_enrollment_id`, `completed_student_id`, and `completed_fee_agreement_id`, and support idempotent replay on matching `idempotency_key`.

## Resolved decisions

- Drafts live in `public.admission_drafts` (`draft` -> `completed` | `discarded`) strictly separate from operational `students`, `student_enrollments`, `student_fee_agreements`, `student_fee_installments`, `student_batch_assignments`, `student_fee_payments`, and `student_enquiries.status` until `/complete` succeeds.
- `intended_payment_payload` rejects sensitive card, PIN, OTP, or banking authentication keys (`400 SENSITIVE_PAYMENT_DATA_FORBIDDEN`); actual payment collection remains a separate operation via `POST /v1/institutes/:instituteId/fee-agreements/:agreementId/payments`.
- Unassigned-branch drafts (`branch_id IS NULL`) remain visible/editable to `all`-branch authorized staff and the creating member (`created_by`) across authorized sessions/devices; branch-assigned drafts follow institute branch access.

## Verification

Migration `20261216180000_admission_drafts.sql` applied locally, catalog security checks (`milestone_01_security.sql`) pass, and unit + live local Supabase integration tests (`tests/admission-drafts.unit.test.ts`, `tests/admission-drafts.integration.test.ts`), typecheck, lint, and build pass. No remote migration was applied.
