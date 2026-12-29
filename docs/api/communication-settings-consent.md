# Communication Settings, Preferences & Consent API

All settings, event policy, reminder policy, member preference and staff consent routes are mounted under `/v1/institutes/:instituteId`. Student preference routes are mounted under `/v1/student/institutes/:instituteId`.

- Auth/tenant isolation follows existing institute and student authentication middleware.
- `GET/PATCH/PUT` policy endpoints enforce `communication.settings.manage` and active subscription context.
- Staff consent endpoints enforce `communication.consent.manage`, active subscription context and branch access (`can_manage_communication_consent`). Responses include `Cache-Control: no-store`.
- Self-preference endpoints require only an active membership (`requireInstituteAuthorization({ requireSubscription: false })`) or active student institute context (`requireStudentInstituteContext`).

## Institute communication settings

### `GET /v1/institutes/:instituteId/communication/settings`

Returns the effective policy for the institute. Institutes without a persisted `communication_settings` row return deterministic defaults with `version: 0`, `updated_at: null`, and `updated_by_member_id: null`.

Default policy (effective settings returned dynamically when no row or key is stored; missing settings never require backfill):
- `channels`: `{ "in_app": true, "email": legacy ?? false, "sms": legacy ?? false, "whatsapp": legacy ?? false }` (reads optional legacy flags from `institutes.settings.communication`).
- `categories`: all 10 approved categories enabled (`announcement`, `enquiry`, `student`, `fees`, `attendance`, `academic`, `exam`, `website`, `communication`, `subscription`).
- `category_channels`: effective 9×4 boolean matrix (`global channel AND category enabled AND (explicit override ?? global channel)`). Unset category overrides inherit global `channels.<ch>`, so unconfigured institutes receive `in_app: true` and `email`/`sms`/`whatsapp: false` while legacy institutes with global external flags remain compatible.
- `overrides`: `{ category_channels, events, reminders }` containing only persisted overrides so callers can distinguish inherited defaults from explicit customizations (COM-BE-34 / `DEC-2026-069`).
- `events`: all 23 currently implemented COM-BE-19 through COM-BE-22 in-app events enabled with `channels: ["in_app"]` only (`enquiry.created`, `student.admission_confirmed`, `student.batch_assignment_changed`, `fees.payment_confirmed`, `fees.receipt_available`, `fees.adjustment_applied`, `fees.refund_processed`, `attendance.absence_finalized`, `attendance.corrected`, `academic.lecture_rescheduled`, `academic.lecture_cancelled`, `academic.holiday_changed`, `academic.material_published`, `academic.assignment_published`, `academic.assignment_deadline_changed`, `academic.assignment_evaluated`, `exam.scheduled`, `exam.schedule_changed`, `exam.cancelled`, `exam.results_published`, `exam.results_corrected`, `website.publication_changed`, `communication.purchase_confirmed`). Unknown, unimplemented, and reminder events remain disabled unless explicitly configured.
- `fees.installment_reminder_due` is the sole COM-BE-45A automatic managed-email event. It remains disabled unless explicitly configured with `enabled: true`, `channels` containing `email`, and `recipients` containing `student`. This event setting does not bypass the global/category email flags, entitlement, current contact, student preference, consent, approved template, managed Resend provider/sender, pricing or reservation checks. The existing in-app reminder continues under its existing policy. Other automatic external event/channel combinations remain blocked.
- `reminders`: default-enabled reminder schedules (`enquiry_follow_up: { enabled: true, recipients: ["member"], channels: ["in_app"], at_due: true }`, `fee_upcoming: { enabled: true, recipients: ["student"], channels: ["in_app"], days_before: [3, 0] }`, `fee_overdue: { enabled: true, recipients: ["student"], channels: ["in_app"], days_after: [3, 6, 9, 12, 15] }`, `assignment_deadline: { enabled: true, recipients: ["student"], channels: ["in_app"], hours_before: [24] }`, `exam_schedule: { enabled: true, recipients: ["student"], channels: ["in_app"], hours_before: 24 }`, `subscription_expiry: { enabled: true, recipients: ["member"], channels: ["in_app"], days_before: [7, 1] }`).
- `low_credit_threshold_micro_paise`: nullable positive integer (`null` by default; low-balance alerts stay inactive until configured).
- `guardians`: `{ "enabled": false, "targeting": "primary" }`.
- `quiet_hours`: `{ "enabled": true, "start": "21:00", "end": "08:00" }` (evaluated in `institutes.timezone`; applies to external communication only, never in-app notifications).

### `PATCH /v1/institutes/:instituteId/communication/settings`

Applies a partial update with optimistic concurrency (`expected_version`). Merges unrelated sections and nested keys against **stored overrides only** (so untouched default event policies are never frozen into `communication_settings.events`) and returns the resolved **effective** configuration matching `GET`.

Request body fields (strict object; at least one section besides `expected_version` is required):
- `expected_version` (integer `0..2147483646`, required)
- `channels`: partial map of `{ in_app, email, sms, whatsapp }` → boolean
- `categories`: partial map of approved categories → boolean
- `category_channels`: partial map of approved categories → partial map of `{ in_app, email, sms, whatsapp }` → `boolean | null` (`null` resets to inherited global channel)
- `events`: partial map of configurable `OUTBOX_EVENT_TYPES` (excludes `auth.*` and `platform.*`) → `{ enabled, recipients, channels } | null` (`null` resets to system default)
- `reminders`: partial map of approved reminder policies
- `guardians`: partial `{ enabled: boolean, targeting: 'primary' | 'all' }`
- `quiet_hours`: partial `{ enabled: boolean, start: 'HH:MM', end: 'HH:MM' }` (`start !== end`)

Enabling a channel in settings does not imply provider configuration, subscription entitlement or credit balance. Provider configuration and billing enforcement remain disabled until subsequent tasks.

## Event policies

### `GET /v1/institutes/:instituteId/communication/events`
### `PATCH /v1/institutes/:instituteId/communication/events`

Returns `{ version, timezone, updated_at, updated_by_member_id, events }`. `PATCH` requires `{ expected_version, events }` with at least one event entry and merges into existing event policies.

Validation rules:
- Rejects `auth.*`, `platform.*` and unknown event identifiers.
- Rejects duplicate channels or recipients.
- Enforces category-specific recipient allowlists:
  - `enquiry`, `website`, `communication`: `member`
  - `announcement`, `academic`, `exam`: `student`, `member`
  - `student`, `fees`, `attendance`: `student`, `member`, `guardian`
- Any policy targeting `guardian` must include at least one external channel (`email`, `sms` or `whatsapp`).

## Reminder policies

### `GET /v1/institutes/:instituteId/communication/reminders`
### `PUT /v1/institutes/:instituteId/communication/reminders`

Returns `{ version, timezone, updated_at, updated_by_member_id, reminders }`. `PUT` requires `{ expected_version, reminders }` and replaces the entire `reminders` configuration map.

Supported reminder keys and schedule fields (each extends `{ enabled, recipients, channels }`):
- `enquiry_follow_up` (`enquiry`): `{ at_due: true }`
- `fee_upcoming` (`fees`): `{ days_before: int[] }` (1–10 unique values, `0..90`)
- `fee_overdue` (`fees`): `{ days_after: int[] }` (1–10 unique values, `1..90`)
- `assignment_deadline` (`academic`): `{ hours_before: int[] }` (1–10 unique values, `1..168`)
- `exam_schedule` (`exam`): `{ hours_before: int }` (`1..168`)

Reminder scheduling and execution are out of scope for COM-BE-04.

## Student communication preferences

### `GET /v1/student/institutes/:instituteId/communication-preferences`
### `PATCH /v1/student/institutes/:instituteId/communication-preferences`

Reads and updates `students.notification_preferences.communication_v1` for the authenticated student in the specified institute context only. Unrelated legacy keys are preserved; legacy boolean flags (`<channel>_enabled` / `<channel>`) provide initial defaults when unset in `communication_v1`.

Response: `{ "data": { "version": 1, "updated_at": "iso|null", "channels": {}, "categories": {} } }`.

`PATCH` accepts partial `{ channels, categories }` (strict object; at least one flag required). Direct client writes to the `communication_v1` key are blocked by database trigger `private.protect_communication_preferences()`.

## Institute member communication preferences & self consent

### `GET /v1/institutes/:instituteId/members/me/communication-preferences`
### `PATCH /v1/institutes/:instituteId/members/me/communication-preferences`

Scoped strictly to the authenticated member's membership in `:instituteId` (multi-institute members have independent preferences per institute).

- Without query parameters, `GET` returns `{ version: 1, updated_at, channels, categories }`.
- With query parameters `{ channel: 'email'|'sms'|'whatsapp', category }`, `GET` returns `{ channel, category, contacts: [{ subject_type: 'member', contact_ref, state, effective_at }] }`.
- `PATCH` accepts either `{ channels, categories }` (preference update, preserving unrelated JSON) or `{ consent: { channel, category, contact_ref, action: 'consent'|'revoke'|'opt_out' } }` (appends a `member_self` consent event).

## Student & guardian communication consent (staff)

### `GET /v1/institutes/:instituteId/students/:studentId/communication-consent`
### `PATCH /v1/institutes/:instituteId/students/:studentId/communication-consent`

Requires `communication.consent.manage` and branch access (owner, `all` branch access, or an active/`on_hold` enrollment in an authorized branch). Returns `404 NOT_FOUND` when out of scope.

- `GET` accepts query `{ channel: 'email'|'sms'|'whatsapp', category }` and returns:
  ```json
  {
    "data": {
      "channel": "sms",
      "category": "fees",
      "contacts": [
        { "subject_type": "guardian", "guardian_slot": 0, "contact_ref": "<64-hex>", "state": "missing|consent|revoke|opt_out", "effective_at": "iso|null" }
      ]
    }
  }
  ```
- Raw phone numbers, email addresses and `evidence_document_id` values are not returned.
- `PATCH` accepts `{ channel, category, contact_ref, action: 'consent'|'revoke'|'opt_out', evidence_document_id? }`.
  - `action: 'consent'` requires `evidence_document_id` referencing a `verified`, `private`, `available`, non-deleted `student_documents` row with `document_type = 'communication_consent'` for the same institute and student.
  - `action: 'revoke'` and `'opt_out'` forbid `evidence_document_id`.
- Contact identity uses keyed HMAC-SHA256 hashes (`COMMUNICATION_CONSENT_KEY`) over normalized institute/channel/destination values. Duplicate guardian destinations collapse once (preferring `is_primary`). Changing a contact changes its hash and invalidates prior grants; revocations/opt-outs on a shared guardian destination remain honored.

## Errors

| Status | Code | Condition |
|---|---|---|
| `400` | `VALIDATION_ERROR` | Invalid payload, unsupported event/channel/recipient/reminder, or malformed query |
| `400` | `INVALID_EVIDENCE` | Missing or ineligible verified private consent document |
| `401` | auth error | Missing/invalid institute or student token |
| `403` | `PERMISSION_DENIED` / `INSTITUTE_UNAVAILABLE` | Missing permission or inactive institute |
| `404` | `NOT_FOUND` | Recipient or student outside caller's tenant/branch scope |
| `409` | `VERSION_CONFLICT` | Stale `expected_version` or concurrent update conflict |
| `409` | `CONTACT_CHANGED` | Contact details changed between lookup and consent write |
| `503` | `CONSENT_KEY_UNAVAILABLE` | Missing/invalid `COMMUNICATION_CONSENT_KEY` outside local dev |

## Internal eligibility service

`evaluateCommunicationEligibility(input, now?)` in `src/modules/communication/settings/eligibility.service.ts` is internal-only (no public HTTP route). It re-reads live settings, recipient status, preferences, contacts, consent history and quiet hours on every evaluation and returns:

- `{ status: 'eligible', reason: 'ELIGIBLE' }`
- `{ status: 'deferred', reason: 'QUIET_HOURS', next_eligible_at }`
- `{ status: 'invalid', reason: 'RECIPIENT_UNAVAILABLE' | 'CONTACT_UNAVAILABLE' | 'CONTACT_CHANGED' }`
- `{ status: 'suppressed', reason: 'CHANNEL_DISABLED' | 'CATEGORY_DISABLED' | 'CATEGORY_CHANNEL_DISABLED' | 'POLICY_DISABLED' | 'TARGET_DISABLED' | 'PREFERENCE_DISABLED' | 'GUARDIAN_DISABLED' | 'CONSENT_MISSING' | 'CONSENT_REVOKED' | 'OPTED_OUT' | 'EXTERNAL_POLICY_PENDING' }`

External channels remain fail-closed after consent verification except managed email for `fees.installment_reminder_due`, which may be prepared when the institute explicitly enables `email` and `student` in that event's existing policy and all global/category, entitlement, contact, preference, consent, template, provider/sender and accounting checks pass. This policy is off by default. Other event email, SMS and WhatsApp remain blocked. Automatic fee reminder requests reuse the existing request and occurrence identity and are revalidated before worker execution. Production real dispatch remains disabled.

Since COM-BE-27, `in_app` evaluations return `{ status: 'eligible', reason: 'ELIGIBLE' }` regardless of quiet hours. Quiet hours apply exclusively to external channels (SMS, WhatsApp, Email).
