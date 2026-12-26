# M06 — Communication Architecture Contract

**Status:** Architecture accepted in principle. COM-BE-01 outbox, COM-BE-02 worker, COM-BE-03 CRM member notifications, COM-BE-04 settings/preferences/consent, COM-BE-05 announcements/audience targeting, COM-BE-06 provider config/credential security and COM-BE-07 sender identity management are implemented locally; remaining Milestone 06 schema, producers and product defaults are pending.
**Decision:** `DEC-2026-060`
**Business requirements:** `../domains/communication.md`
**Logical schema:** `../database/06-communication-website.md` Part A and finalization addendum.

## Boundaries

- Preserve `institute_notifications`, current student notification API shapes and current event keys. Existing trigger paths remain until individually migrated.
- New business events are inserted into `shared_outbox_events` in the originating transaction. Workers resolve recipients and create in-app records/deliveries after commit.
- `communication_requests` is the durable parent for manual, bulk, announcement and scheduled sends. The outbox is not the business request record.
- Requests support nullable/system actors, tenant-safe optional `announcement_id`, idempotency and aggregate progress. Draft/scheduled requests can be edited or rescheduled until publication; publication freezes content and audience.
- Request recipients are resolved at publication, deduplicated by student/member/guardian slot and destination, and retained as a protected snapshot. Announcement access follows this resolved audience, not institute membership alone.
- `institute_notification_deliveries` is the durable per-recipient/channel queue. Attempt and callback history are separate append-only records.
- `communication_usage_reservations` persists full-request allowance/credit holds and price/unit snapshots. Bulk funding reservation is atomic before dispatch; ledger rows reference reservations with tenant-safe FKs and deterministic idempotency keys.
- `communication_prices` uses exact integer micro-paise; deliveries, reservations and settlements preserve immutable price ID, billable unit, unit price, currency, estimated units and settled amount snapshots.
- `communication_consent_events` is append-only, contact-specific evidence for consent, opt-out and revocation; existing student/member/guardian structures remain authoritative for identity and contact data.
- Reuse existing students, members, guardian contact details, branches, enrollments, academic/finance/enquiry/website records, institute timezone, subscription and entitlement structures. No generic recipient or guardian account domain.
- PostgreSQL workers use short `SKIP LOCKED` claims, lease owner, expiry and fencing. Provider calls occur outside transactions. pg_cron may enqueue/recover scheduled database work, not send provider messages.
- No exact-once external delivery guarantee and no automatic provider failover. Uncertain outcomes require reconciliation.

## Implemented slice: COM-BE-01

Branch `feat/com-be-01-communication-outbox` adds the initial `shared_outbox_events` table, a restricted internal publishing RPC, the private transaction-aware enqueue helper and Zod event envelope contracts. The table has tenant/platform ownership checks, a bounded safe payload contract, global idempotency, processing defaults, lease/fencing fields, RLS and service-role restrictions. Business database functions can call the private helper in the originating transaction. The service-role RPC only publishes an event and cannot make a separate business operation atomic. Existing notification triggers and APIs remain unchanged. No event producers, worker, or other Milestone 06 tables are implemented. See [`com-be-01-communication-foundation-outbox.md`](com-be-01-communication-foundation-outbox.md).

COM-BE-02 adds a separately runnable worker with atomic database claims, `SKIP LOCKED`, lease recovery/renewal, fencing-guarded transitions, retry handling, and typed handler registration. COM-BE-03 registers the approved member invitation notification handler; the worker remains disabled by default. COM-BE-04 adds institute communication settings, event/reminder policies, versioned student/member preference JSON protection, append-only contact-specific consent events, quiet-hours calculation and the internal eligibility evaluation service. COM-BE-07 adds `communication_sender_identities`, `communication_sender_assignments`, `communication_sender_defaults`, `service_apply_sender_verification`, internal `resolveSenderIdentity`, and platform/institute sender management APIs. Verification-sensitive edits invalidate stale approvals via DB trigger. Real remote verification and delivery adapters belong to COM-BE-12–14. Existing student notification triggers and APIs are unchanged. See [`com-be-02-communication-worker.md`](com-be-02-communication-worker.md), [`com-be-03-crm-in-app-notifications.md`](com-be-03-crm-in-app-notifications.md), [`com-be-04-communication-settings-consent.md`](com-be-04-communication-settings-consent.md), [`com-be-05-announcements-audience-targeting.md`](com-be-05-announcements-audience-targeting.md), [`com-be-06-provider-config-credentials.md`](com-be-06-provider-config-credentials.md) and [`com-be-07-sender-identity-management.md`](com-be-07-sender-identity-management.md).

## APIs by implementation status

Tenant routes use institute authentication, tenant context and operation-specific RBAC/branch authorization. CRM self-notification routes are restricted to the authenticated member and do not require a separate permission. Payloads and destinations are redacted according to role. Mutating send/publish/purchase/recovery operations require idempotency keys where noted.

| Group | Proposed routes and capabilities |
|---|---|
| CRM notifications | **Implemented in COM-BE-03:** `GET /v1/institutes/:instituteId/notifications`; `GET .../notifications/unread-count`; `PATCH .../notifications/:id/read`; `POST .../notifications/read`; `POST .../notifications/read-all`. Active institute member self-access, tenant isolation and expiration filtering. See [`docs/api/crm-notifications.md`](../api/crm-notifications.md). |
| Requests | `GET/POST /v1/institutes/:instituteId/communication/requests`; `GET/PATCH .../requests/:id`; `POST .../requests/:id/cancel`; `GET .../requests/:id/reconciliation`; authorized `POST .../requests/:id/recover` for definite failures only. Supports individual, bulk, scheduled, editing/rescheduling before publication, cancellation and progress. |
| Preview/estimate | **Audience preview implemented in COM-BE-05:** `POST .../communication/audience-preview` (no PII, no reservation). Cost estimation (`POST .../communication/cost-estimate`) remains pending. See [`docs/api/announcements.md`](../api/announcements.md). |
| Announcements | **Implemented in COM-BE-05:** `GET/POST /v1/institutes/:instituteId/announcements`; `GET/PATCH/DELETE .../announcements/:id` (draft/scheduled edits, draft-only delete); `POST .../:id/schedule`; `POST .../:id/cancel-schedule`; `POST .../:id/publish`; `POST .../:id/withdraw`; `POST .../:id/correct`; `POST .../:id/archive`. Published content is immutable; automatic scheduled execution is pending COM-BE-10. See [`docs/api/announcements.md`](../api/announcements.md). |
| Settings/events/reminders | **Implemented in COM-BE-04:** `GET/PATCH .../communication/settings`; `GET/PATCH .../communication/events`; `GET/PUT .../communication/reminders`. Requires `communication.settings.manage`, optimistic concurrency and strict catalogue validation. See [`docs/api/communication-settings-consent.md`](../api/communication-settings-consent.md). |
| Templates | `GET/POST .../communication/templates`; `GET/PATCH .../templates/:id`; `POST .../templates/:id/submit-approval`. Approvals bind exact provider account, sender, version and language. |
| Providers/senders | **Implemented in COM-BE-06 & COM-BE-07:** `.../communication/providers*` (platform + institute) and `.../communication/sender-identities*` (platform + institute, managed assignments, defaults, simulated verification). No credentials returned. Real remote verification/delivery belongs to COM-BE-12–14. See [`docs/api/communication-providers.md`](../api/communication-providers.md) and [`docs/api/communication-senders.md`](../api/communication-senders.md). |
| Delivery/usage | `GET .../communication/deliveries`; `GET .../deliveries/:id`; `GET .../communication/usage`. Tenant/branch permission and redacted destinations. |
| Consent | **Implemented in COM-BE-04:** `GET/PATCH /v1/student/institutes/:instituteId/communication-preferences`; `GET/PATCH .../members/me/communication-preferences`; authorized institute staff `GET/PATCH .../students/:studentId/communication-consent`. Consent changes retain append-only evidence and fail closed for external delivery. See [`docs/api/communication-settings-consent.md`](../api/communication-settings-consent.md). |
| Credits | `GET .../communication/credits`; `GET .../credits/ledger`; `GET/POST .../credit-purchases`; `GET .../credit-purchases/:id`. Owner/billing permission. Razorpay payment verification is server side. |
| Student | Preserve current `/v1/student/notifications*` contract; add `GET /v1/student/announcements` for published records in the authenticated student’s resolved audience. |
| Platform | `GET/POST/PATCH /v1/platform/communication/providers`; `GET/POST /v1/platform/communication/prices`; `GET /v1/platform/communication/usage`; `GET /v1/platform/communication/credits/:instituteId/ledger`; `POST .../credits/:instituteId/adjustments`. Platform provider/commercial/finance permissions. |
| Callbacks | `POST /v1/webhooks/communication/:provider`; `POST /v1/webhooks/razorpay/communication`. Verify provider signature, callback identity and unique event/payment ID. No public worker APIs. |

## Event contract reconciliation

One authoritative source is emitted once per completed business transition. Website enquiry is `enquiry.created` with website source metadata, not a second event. Admission confirmation includes enrollment created by that admission; standalone enrollment creation is separate only when it is an independent operation. Payment confirmation and receipt availability are distinct purposes. Initial lecture generation is not rescheduling. Attendance corrections are not new finalized absences. A terminal delivery failure is emitted once per delivery and cannot recursively generate another failure notice.

| Event family | Authoritative source / recipients |
|---|---|
| Account | StudentConnect auth activation, password reset, student activation, institute/platform invitation: existing account/invite recipient, essential path independent of institute credit. |
| Enquiry | Enquiry insert, including website intake; authorized CRM staff. Follow-up reminder from due follow-up + still-open enquiry; assigned/scoped staff. |
| Student lifecycle | Completed admission; standalone enrollment; effective batch assignment change. Student/eligible guardian and scoped staff per consent policy. |
| Fees | Installment reminder from current unpaid obligation; confirmed collection; separately available receipt; final adjustment/refund state. Student/eligible guardian and finance staff. Preserve current in-app event keys. |
| Attendance | Finalized absent record only; student/eligible guardian and scoped staff. Corrections do not replay absence. |
| Academic | Material/assignment publication, meaningful deadline revision, evaluation availability, lecture publication/reschedule/cancellation, holiday change. Resolve current effective course/batch recipients and dedupe. |
| Exams | Scheduled/published, schedule revision, cancellation, official results publication, ranking publication and reward status. Preserve current roster resolution and event keys. |
| Website | Website publication state change to authorized institute admins; enquiry remains the common enquiry event. |
| Subscription | Trial started, expiring/expired period, confirmed SaaS payment; owner/platform finance. SaaS payment integration is separate and pending. |
| Communication operations | Provider config status change; terminal delivery failure; credit threshold; verified purchase; manual adjustment. Scoped admins/owners/platform ops; operational failure notifications are suppressed/rate-limited. |

Exact channel defaults and message variables remain per-event product content, not implied by the event’s existence. Avoid private amounts, grades, payment references or notes unless separately approved.

## Local and production gates

Local external sends are simulated by default. Credential config is disabled until a dedicated `COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY` (256-bit key material, independent of JWT secrets) is securely provisioned, versioned, rotatable and recoverable. Validate it at startup only when real credential mode is enabled; keep decryption service-only and redact values. Production activation additionally requires provider account/sender/template/callback approval and verified capabilities. Razorpay production, provider pricing, tax/refund/chargeback policy, regulatory consent rules and retention decisions gate only affected live operations; they do not block unrelated schema/worker foundation work.

## Product defaults (pending confirmation)

INR prepaid credits with exact integer micro-paise (`1 INR = 100,000,000 micro-paise`); Razorpay amounts in integer paise; monthly per-channel allowance reset in institute timezone without rollover; allowance first; no negative balance; full bulk reservation before dispatch; automated paid channels skipped on insufficient funds; managed-provider usage only consumes StudentConnect credits; no automatic failover; uncertain outcomes reconciled before retry/release; publication-time audience snapshot; immutable published content with withdrawal/correction; no guardian accounts; consent-aware guardian targeting; configurable 9 PM–8 AM quiet hours; auth emails independent; push outside M06.
