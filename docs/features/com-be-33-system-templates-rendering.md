# COM-BE-33 — System Templates & Automatic Message Rendering

## Summary

Completes the system template catalog across `in_app`, `email`, `sms`, and `whatsapp`, aligns `TEMPLATE_VARIABLES` with all seeded/canonical variables, adds one deterministic PostgreSQL resolver/renderer (`private.resolve_and_render_in_app_template()`), and wires all 4 SQL automatic notification handlers to resolve and render active institute/system templates using authoritative database data.

No new tables, HTTP endpoints, workers, caches, or dependencies were introduced.

## System Template Catalog (After COM-BE-33)

- **`in_app` (complete coverage — 37 active system templates):**
  - Added: `attendance.corrected`, `exam.cancelled`, `exam.results_corrected`, `website.publication_changed`.
  - Preserved all 33 previously seeded `in_app` templates (`enquiry.*`, `student.*`, `fees.*`, `attendance.absence_finalized`, `academic.*`, `exam.*`, `ranking.published`, `reward.status_changed`, `announcement.published`, `communication.*`, `platform.subscription.expiring`).
- **`email` (8 active baseline templates with `use_layout: true`):**
  - Added: `fees.installment_reminder_due`, `fees.payment_confirmed`, `attendance.absence_finalized`, `academic.holiday_changed`, `exam.scheduled`, `exam.approaching`, `exam.results_published`.
  - Preserved: `student.admission_confirmed` (`en`, `hi`).
- **`sms` (8 active unapproved baseline definitions):**
  - Added: `fees.payment_confirmed`, `attendance.absence_finalized`, `academic.holiday_changed`, `exam.scheduled`, `exam.approaching`, `exam.results_published`.
  - Preserved: `student.admission_confirmed`, `fees.installment_reminder_due`.
- **`whatsapp` (8 active unapproved `utility` definitions):**
  - Added: `fees.payment_confirmed`, `attendance.absence_finalized`, `academic.holiday_changed`, `exam.scheduled`, `exam.approaching`, `exam.results_published`.
  - Preserved: `student.admission_confirmed`, `fees.installment_reminder_due`.

External `sms` and `whatsapp` system templates have **no** fabricated provider or DLT IDs and return `APPROVAL_NOT_FOUND` from `resolveTemplate()` until explicitly approved.

## Template Resolution Precedence & Safety

`private.resolve_and_render_in_app_template(p_institute_id, p_template_key, p_variables, p_default_title, p_default_message, p_prefer_default_for_system)` mirrors `resolver.service.ts` and `renderer.ts`:
1. Active `institute`-owned template (`ownership_model = 'institute'`, `institute_id`, `template_key`, `channel = 'in_app'`, `language = 'en'`, `status = 'active'`).
2. Active `system`-owned template (`ownership_model = 'system'`, `institute_id IS NULL`, `template_key`, `channel = 'in_app'`, `language = 'en'`, `status = 'active'`).
3. Draft/disabled custom templates are automatically ignored.
4. Substitutes `{{variable}}` tokens using authoritative DB values (zero client-provided text), escapes regex replacement metacharacters (`\`, `&`), strips CR/LF from titles, and caps `title` (200 chars) / `message` (2000 chars).
5. If a template yields empty content or leaves any unresolved `{{` / `}}`, it safely falls back to the authoritative handler default (never emits raw placeholders).
6. Historical notification rows are never mutated when templates are updated; activated template versions remain immutable (`ACTIVATED_TEMPLATE_IMMUTABLE`).

## Integrated Handlers

- `service_handle_student_lifecycle_notification`: `enquiry.created`, `enquiry.assigned`, `enquiry.follow_up_due`, `student.admission_confirmed`, `student.batch_assignment_changed`.
- `service_handle_fee_communication_event`: `fees.installment_reminder_due`, `fees.agreement_available`, `fees.installment_due_date_changed`, `fees.payment_confirmed`, `fees.receipt_available`, `fees.adjustment_applied`, `fees.refund_processed`.
- `service_handle_academic_communication_event`: `attendance.absence_finalized`, `attendance.corrected`, `academic.lecture_rescheduled`, `academic.lecture_cancelled`, `academic.holiday_changed`, `academic.assignment_approaching`, `exam.scheduled`, `exam.approaching`, `exam.schedule_changed`, `exam.cancelled`, `exam.results_published`, `exam.results_corrected`, `ranking.published`, `reward.status_changed`.
- `service_handle_com_be22_owner_notification`: `website.publication_changed`, `communication.purchase_confirmed`.

Note: `p_prefer_default_for_system = true` is passed only where state-specific copy must stay distinct without splitting keys (e.g., `fee_upcoming` vs `fee_overdue` vs `on_due_date`, `website` vs CRM enquiry source, `admission_confirmed` initial batch suffix, `HOLIDAY_DECLARED` vs `HOLIDAY_UPDATED`, `Assignment due tomorrow` vs custom offsets). Whenever an institute activates a custom template for any of those keys, the institute template always takes precedence and renders with authoritative variables.

## Canonical Variables Added to `TEMPLATE_VARIABLES`

Added to `src/modules/communication/templates/variables.ts`:
`enquiry_source`, `followup_at`, `subject_name`, `payment_date`, `refund_amount`, `due_at`, `holiday_start_date`, `holiday_end_date`, `reward_name`, `website_name`, `credits_count`, `purchase_reference`.

## Remaining Limitations

- `academic.material_published`, `academic.assignment_published`, `academic.assignment_deadline_changed`, and `academic.assignment_evaluated` retain their inline titles/messages (using authoritative assignment/material titles directly from DB rows) when no override is configured; full per-event unification is optional follow-up.
- `HOLIDAY_DELETED` and `HOLIDAY_SCOPE_REMOVED` use fixed clear cancellation/scope-change copy because the deleted holiday row is gone at processing time.
- External provider approvals (DLT / WhatsApp templates) and real external delivery remain pending provider onboarding and COM-BE-37.

## Migration

- `supabase/migrations/20261228030000_com_be_33_system_templates_rendering.sql`
