# COM-BE-22 — Website, Subscription & Operational Events

## Scope and implementation status

COM-BE-22 is partially implemented. This change adds supported, transactional events with an existing authorized institute in-app notification destination. No external provider calls or payments are made.

| Existing operation | Transaction boundary | Event | Ownership / recipient | Result |
|---|---|---|---|---|
| Publish or republish an institute website | `publish_website` updates `institute_websites`; an after-update trigger enqueues in the same transaction | `website.publication_changed@1` with website aggregate and published revision | Institute-funded in-app record; active institute owner only | One deduplicated CRM notice per published revision. Draft edits and failed publication produce no event. |
| Verify and fund a communication credit purchase | COM-BE-18 `service_complete_communication_credit_purchase` already inserts the event with the funding ledger and paid state | `communication.purchase_confirmed@1` | Platform-funded confirmation persisted in existing institute CRM notification sink; active institute owner only | New fenced worker consumer checks captured payment, funded status and immutable purchase ledger before writing one in-app notice. It does not reserve or deduct credits. |
| Submit a website enquiry | COM-BE-19 inserts `student_enquiries` and enqueues canonical `enquiry.created` | `enquiry.created@1`, source `website` | Existing COM-BE-19 recipient policy | Reused unchanged; there is no second website enquiry event or notice. |

Outbox notification persistence and fenced event completion share one PostgreSQL transaction. Notification event keys are stable per website revision or purchase ID. Recipient resolution uses `institutes.owner_member_id` and requires that owner membership to remain active. No recipient email matching or public event publishing endpoint is involved.

## Explicit unsupported or unapproved behavior

- No platform notification persistence or platform administrator alert recipient service exists. Platform-wide subscription, provider, sender, template, delivery, and payment reconciliation alerts remain blocked for COM-BE-23 or an approved platform notification destination.
- Platform subscription lifecycle mutations exist, including trials and scheduled activation/expiration, but approved subscription reminder offsets, communication templates/recipient policy, and a platform notification sink are not available here. No trial/paid reminder offsets or payment-confirmation claims were added. Existing subscription calculations and entitlement state are unchanged.
- COM-BE-17 has no approved configurable low-balance, balance exhaustion, or per-channel allowance alert thresholds and recovery/cooldown state. No illustrative thresholds or new alert persistence were introduced.
- Provider readiness/reconciliation states do not define an approved operational alert aggregation threshold or cooldown. Provider, sender, template, terminal-delivery and reconciliation alerts remain unimplemented.
- Website domain verification does not provide an authoritative production verification transition for this task; no domain success/failure communication was added.
- Website publication currently sends an in-app notice only. It does not render templates or external communications. Environment-specific URL construction remains frontend/configuration-owned; the event carries no URL.
- No API contract changed. Existing authentication SMTP messages are untouched.

## Security and accounting

The website trigger can publish only from an authoritative tenant-owned `institute_websites` row. The purchase consumer confirms the event institute matches the purchase, then verifies captured/funded state and the corresponding immutable ledger entry. Both consumers write only to the active institute owner’s existing self-scoped CRM inbox. The outbox and handler RPC remain inaccessible to `anon` and `authenticated`; the worker uses `service_role` and fencing checks.

Credit purchase confirmation is treated as platform-funded. It writes an in-app notification and does not call the communication delivery/accounting pipeline, so institute allowance and prepaid balance are unchanged. Real external delivery remains disabled.

## Verification

- Unit coverage validates the minimal website revision and purchase event payload contracts.
- The database consumer is migration-backed and uses worker fencing plus durable notification event-key uniqueness. Full local PostgreSQL integration coverage for website publication rollback, purchase funding, owner authorization and duplicate worker execution is still required.
- Migration `20261227150000` was applied to the authorized local database without reset; local migration status reports it applied. The RPC signature is synchronized in `src/types/supabase.ts`.
- Focused unit tests (6/6), typecheck, lint, and build pass. Full local PostgreSQL workflow coverage for publication rollback, purchase funding, owner authorization and duplicate worker execution remains outstanding.

COM-BE-22 remains in progress until the unsupported platform sink, subscription reminder policy, financial alert thresholds, operational alert policy and database integration workflows are resolved and implemented.
