# Individual & Bulk Communication API

Centralized manual communication reuses the shared `communication_requests` and `communication_request_recipients` tables introduced in COM-BE-05, the transactional outbox/worker (COM-BE-01/02), settings/consent/eligibility (COM-BE-04), provider configuration resolver (COM-BE-06), sender identity resolver (COM-BE-07), and template resolver/renderer (COM-BE-08).

In-app communication for students and institute members uses the PostgreSQL worker (`communication.request_submitted@1`). Real external delivery (email, SMS, WhatsApp) remains disabled by the execution guard. Provider adapters exist, but COM-BE-17 allowance/credit reservations are not wired into delivery generation, so the implementation is not ready to enable paid external dispatch.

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
  - Real external dispatch is blocked (`422 EXTERNAL_DELIVERY_UNAVAILABLE`) unless `simulate_external: true` (non-production only) or `allow_partial_channels: true` with `in_app`.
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
