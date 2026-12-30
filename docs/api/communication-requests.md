# Individual & Bulk Communication API

Centralized manual communication reuses the shared `communication_requests` and `communication_request_recipients` tables introduced in COM-BE-05, the transactional outbox/worker (COM-BE-01/02), settings/consent/eligibility (COM-BE-04), provider configuration resolver (COM-BE-06), sender identity resolver (COM-BE-07), and template resolver/renderer (COM-BE-08).

In-app communication for students and institute members uses the PostgreSQL worker (`communication.request_submitted@1`). Real external delivery (email, SMS, WhatsApp) remains disabled by the execution guard. Immediate managed Resend email preparation now resolves the authoritative managed selling price and uses COM-BE-17 allowance/credit reservations; provider execution remains disabled.

## Permissions

- `communication.requests.read` — preview communications, list requests, view details and masked recipient outcomes.
- `communication.requests.send` — submit individual/bulk requests and cancel eligible unprocessed requests.
- Enquiry targeting (`enquiry`, `branch_enquiries`, `all_enquiries`, or `recipient_categories` containing `enquiry`) additionally requires `student.enquiries.read` or `student.enquiries.manage` (or institute owner).
- Institute-wide targeting (`all_students`, `all_staff`, `all_members`, `all_enquiries`) requires `all`-branch access.

## Endpoints (`/v1/institutes/:instituteId/communication`)

Note: `POST /communication/audience-preview` remains in [announcements.md](announcements.md) and is reused directly without duplication.

- `POST /preview` (`read`) — side-effect-free individual/bulk preview returning:
  - recipient counts by category (`student_count`, `member_count`, `guardian_count`, `enquiry_count`)
  - outcome counts (`eligible_count`, `eligible_in_app_count`, `deferred_count`, `suppressed_count`, `invalid_count`)
  - `channel_summary`, `exclusion_reasons`
  - `channel_readiness` (provider, sender, template availability and sample rendered output)
  - `sample_recipients` (up to 5, masked destinations only)
  - `informational_only: true`, `external_delivery_enabled: false` (no pricing or misleading zero-cost estimate).
- `POST /cost-estimate` (`read`) — side-effect-free pricing estimate using the same tenant/branch-authorized audience and channel/template resolution. Returns intended/eligible/excluded counts, billable units, exact `*_micro_paise` decimal strings, price ID/version where available, configured allowance limit, current period counters and explicit unavailability reasons. In-app is zero-priced; institute-owned providers identify institute billing responsibility. Estimates reserve no funds, write no ledger entry and send no delivery; `estimate_is_final` and `external_delivery_enabled` are false. Missing/unresolved pricing is reported explicitly.
- `POST /requests` (`send`) — transactional, idempotent submission (`idempotency_key` + canonical SHA-256 `request_hash`):
  - Repeat with same key & content returns `200` (`already_exists: true`).
  - Repeat with same key & different content returns `409 IDEMPOTENCY_CONFLICT`.
  - Custom `sms`/`whatsapp` content is rejected (`400 CUSTOM_CHANNEL_NOT_PERMITTED`).
  - An immediate non-simulated request may prepare and reserve managed Resend email deliveries only when the selected provider is StudentConnect-managed, active, remotely verified and configured, an assigned managed sender is active and remotely verified, the managed email entitlement is enabled, each included recipient has a current eligible email contact, consent and enabled policy, and an active authoritative price is configured. Price scope is `email` / `resend` / `managed` / `GLOBAL` / `standard` / `email_recipient`; each email recipient reserves one unit. The response keeps `external_delivery_enabled: false` and includes `external_preparation` with `prepared|blocked`, generated/existing/skipped/reserved/reused-reservation counts and a safe reason when blocked. The same summary is persisted under the email provider summary for request reads and retry recovery.
  - Other non-simulated external channels remain unavailable. With `allow_partial_channels: true` and `in_app`, in-app delivery can proceed when email preparation is blocked; the persisted provider/sender summary and recipient channel summaries retain the reason. Without partial delivery, unavailable provider/sender or ineligible email recipients are rejected.
  - Scheduled manual individual/bulk email requests are accepted only when the current managed provider and sender are ready. They do not generate or reserve deliveries at submission. At the scheduled execution time, the scheduler freezes the current eligible recipient set, generates deliveries, resolves current provider/sender/policy/contact/consent eligibility, and reserves authoritative pricing before the worker can execute. If preparation is interrupted, the existing scheduler retries idempotently. Cancellation before execution prevents provider execution.
  - Manual email requests may include up to 10 existing institute-owned private file references in `attachments`. Each file must be available, institute-scoped, use an allowed type and be at most 10 MiB; the Resend encoded attachment total is capped at 40 MiB. Delivery rows retain immutable file metadata references. The worker rechecks request ownership and attachment metadata, fetches bytes from private storage, and fails closed if a file is missing, changed, unsupported or too large. The Resend API receives Base64 content; no public file URL is created.
  - Delivery generation and accounting reservation occur after the request submission RPC commits, so they are not one transaction. The existing COM-BE-17 batch RPC atomically snapshots the effective price ID/version, unit selling price, currency and estimated amount onto each delivery, reserves included allowance first, then eligible prepaid credit, and rolls back the complete batch if any item fails. A blocked request retains its committed request and any queued unreserved delivery rows, persists the preparation reason, leaves in-app processing independent, and can safely retry with the same idempotent request. Existing active reservations are reused. Delivery APIs expose `accounting_reservation_status: "unreserved"` until reservation succeeds.
  - The delivery worker remains hard-coded simulated-only and the execution guard still rejects real managed delivery. No provider request occurs, even after a successful reservation.
  - Pure `simulate_external` submissions persist with `status: 'submitted'`, `external_simulation_only: true`, recipient `processing_status: 'simulated'`, and do **not** enqueue outbox events or mark messages delivered.
  - Client-supplied authoritative variables (`institute_name`, `student_name`, `guardian_name`, `enquiry_name`) are ignored and resolved from database records.
- `GET /requests` (`read`) — paginated request history (`request_type`, `category`, `channel`, `status`, `from`, `to`, `limit`, `offset`).
- `GET /requests/:requestId` (`read`) — safe request detail, counts, provider/sender/template summary and lifecycle metadata.
- `GET /requests/:requestId/recipients` (`read`) — paginated masked recipient outcomes (`recipient_type`, `processing_status`, `eligibility_status`, `limit`, `offset`). Direct `authenticated` table reads are denied.
- `POST /requests/:requestId/cancel` (`send`) — cancels eligible requests in `draft`, `submitted`, `queued`, or `scheduled` state (optional `reason`). Pending recipients become `cancelled`. Workers revalidate request status under row lock (`FOR UPDATE`). Announcements must use `/announcements/:id/withdraw`.

## Recipient categories & deduplication

| Recipient type | Channels | Deduplication & rules |
|---|---|---|
| `student` | `in_app`, external | Deduplicated by `student_id` across overlapping branches/courses/batches/enrollments. |
| `member` | `in_app`, external | Deduplicated by `member_id`. |
| `guardian` | External only | Uses existing `students.guardian_details` + HMAC destination fingerprint. Non-personalized messages deduplicate shared phone/email across students; student-personalized messages remain distinct per student. Never receives `in_app`. |
| `enquiry` | External only | Uses `student_enquiries`. Fails closed for external delivery until consent/policy approval (`CONSENT_MISSING`). Never receives `in_app` (`UNSUPPORTED_RECIPIENT_CHANNEL`). |

Bulk limit: **500 base recipients** per request (`BULK_LIMIT_EXCEEDED`).

## Request lifecycle

`draft`, `submitted`, `queued`, `scheduled`, `published`, `processing`, `completed`, `partially_completed`, `failed`, `cancelled`.

Worker handler `service_handle_communication_request_submitted` revalidates active status, `auth_id`, institute channel/category settings, and recipient `communication_v1` preferences before creating `institute_notifications` rows with `communication_request_id` and stable `event_key = 'communication_request:<request_id>'`.

## Contextual source references (COM-BE-35)

`POST /communication/preview` and `POST /communication/requests` accept an optional `source_reference`:

```json
{"source_reference":{"resource_type":"fee_installment","resource_id":"<uuid>"}}
```

Supported resource types are `enquiry`, `student`, `fee_installment`, `batch`, `attendance_absence`, `lecture`, `holiday`, `assignment`, `examination`, and `published_result`. The reference is resolved inside the active institute, requires the matching domain read permission (or institute ownership), and is persisted in the existing `audience_criteria` JSON. No new table or generic polymorphic reference is used.

When `targets` is empty, the backend derives the resource audience using existing audience selectors. When targets are supplied, each must stay within the referenced resource audience. The contextual resource determines the category; a mismatching request category is rejected. With a contextual reference, an omitted `recipient_categories` defaults to `enquiry` for an enquiry and `student` for other resources. Guardian recipients still need explicit selection and an eligible external channel.

Contextual lookups provide server authoritative template variables. Client-supplied values for those variables are discarded. In template mode, omission of both `template_id` and `template_key` selects the resource’s current system template when one is mapped; a context without a mapped default still requires a template key. Explicit template selections retain existing compatibility and approval checks.

Example single installment preview (fee amount and due date are resolved from current database state):

```json
{
  "request_type": "individual",
  "category": "fees",
  "channels": ["in_app"],
  "targets": [],
  "recipient_categories": [],
  "source_reference": {"resource_type": "fee_installment", "resource_id": "<installment-uuid>"},
  "composition": {"mode": "template", "variables": {}}
}
```

Example batch request preview:

```json
{
  "request_type": "bulk",
  "category": "student",
  "channels": ["in_app"],
  "targets": [],
  "recipient_categories": [],
  "source_reference": {"resource_type": "batch", "resource_id": "<batch-uuid>"},
  "composition": {"mode": "custom", "title": "Batch update", "content": "A message for your batch."}
}
```

The preview remains side-effect free and returns a `context` object containing the validated source reference, category, and resolved message variables. Submission repeats context resolution; scheduled requests resolve the same source reference and audience again at execution time. A settled/superseded fee installment, cancelled lecture/exam, removed holiday, unpublished result, or otherwise unavailable source fails closed.

Current limits: one source reference is accepted per request, so bulk fee reminders spanning multiple installment IDs do not yet get per-installment authoritative variables. Enquiry recipients remain external-only and fail closed under current consent policy; this integration does not infer consent from the enquiry record. Contextual requests do not yet expose an automatic-versus-manual communication history comparison.

Additional contextual references use the same preview/submission endpoint and common request envelope:

- Enquiry follow-up: `{"category":"enquiry","source_reference":{"resource_type":"enquiry","resource_id":"<enquiry-uuid>"},"targets":[],"recipient_categories":[],"channels":["email"],"request_type":"individual","composition":{"mode":"template","variables":{}}}`. This can preview the contact, but current enquiry consent/provider guards keep external delivery unavailable; an in-app enquiry contact is unsupported.
- Holiday notice: `{"category":"academic","source_reference":{"resource_type":"holiday","resource_id":"<holiday-uuid>"},"targets":[],"recipient_categories":[],"channels":["in_app"],"request_type":"bulk","composition":{"mode":"template","variables":{}}}`. Audience derives from the holiday branch or institute-wide scope.
- Examination reminder: `{"category":"exam","source_reference":{"resource_type":"examination","resource_id":"<exam-uuid>"},"targets":[],"recipient_categories":[],"channels":["in_app"],"request_type":"bulk","composition":{"mode":"template","variables":{}}}`. Audience derives from the examination’s participating batches.
- Attendance absence: use `resource_type: "attendance_absence"` and the existing attendance record ID with category `attendance`.
- Lecture schedule: use `resource_type: "lecture"` and the existing lecture ID with category `academic`.
- Assignment deadline: use `resource_type: "assignment"` and the published assignment ID with category `academic`.
- Published result: use `resource_type: "published_result"` and a result record ID with category `exam`; the exam must already be published.

Submission adds `idempotency_key` and may add `scheduled_at`; for example, the fee preview body above becomes a request body by adding `"idempotency_key":"fee-reminder-<unique-key>"`. The response includes the request ID/status and `source_reference`. Scheduled requests revalidate source state and audience at execution.

Illustrative single-installment preview response shape (IDs and values are placeholders, not a captured local test result):

```json
{
  "data": {
    "request_type": "individual",
    "category": "fees",
    "channels": ["in_app"],
    "composition_mode": "template",
    "context": {
      "source_reference": {"resource_type": "fee_installment", "resource_id": "<installment-uuid>"},
      "category": "fees",
      "variables": {"outstanding_amount": 7500, "due_date": "2027-01-15"}
    },
    "recipient_count": 1,
    "student_count": 1,
    "eligible_count": 1,
    "eligible_in_app_count": 1,
    "exclusion_reasons": {},
    "channel_readiness": {"in_app": {"template": {"available": true, "template_key": "fees.installment_reminder_due"}}},
    "sample_recipients": [{"recipient_type": "student", "destination_masked": "********1234", "eligibility_status": "eligible", "eligibility_reason": "ELIGIBLE"}],
    "informational_only": true,
    "external_delivery_enabled": false
  }
}
```
