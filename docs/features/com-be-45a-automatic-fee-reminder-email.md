# COM-BE-45A — Automatic Email Foundation & Fee Reminder Integration

- **Status:** Implemented locally; partial verification
- **Decision:** [`DEC-2026-073`](../DECISIONS.md)
- **Scope:** One automatic managed-email event, `fees.installment_reminder_due`; production dispatch stays hardcoded off.

## Policy and eligibility

The new automatic path is disabled by default. An institute must explicitly enable `fees.installment_reminder_due` with `channels: ["email"]` and `recipients: ["student"]` through the existing communication events settings API. Existing global and `fees` category email policy, active managed-email entitlement, current student email/contact fingerprint, student preferences, current email consent, active template, managed Resend provider, assigned sender, authoritative pricing and reservation checks still apply. Other event keys and external channels retain `EXTERNAL_POLICY_PENDING` or their existing restrictions.

The existing active system email template `fees.installment_reminder_due` is selected through the contextual fee installment resolver. Existing authoritative installment, agreement, enrollment and student records provide the template variables. A missing or unusable template fails closed through the existing request preparation path.

## Durable request and recovery identity

No new request table or source columns were needed. The existing `communication_requests` row stores `request_type = automated`; `audience_criteria.automatic_source` records event type and ID, occurrence key, fee reminder category, installment ID, deadline revision and interval key. `source_reference` retains the existing `fee_installment` context. The idempotency key is `auto:fees.installment_reminder_due:<occurrence_key>`.

Retries reuse the same tenant-scoped request key; existing request-recipient and delivery idempotency, plus the usage reservation uniqueness contract, prevent duplicate recipients, deliveries and reservations. A retry before request creation can create the request; a retry after creation reuses it and continues the existing delivery preparation stages. A transient database/service error is propagated to outbox retry. A policy, eligibility, template, provider or funding block is recorded as an intentional preparation outcome and does not block the original in-app reminder.

## Transaction boundaries and event flow

`fee-communication.handler` prepares the email first through `submitCommunicationRequest()`, which persists the request using the existing service RPC and then generates deliveries and reserves authoritative accounting units. The existing `service_handle_fee_communication_event` remains a separate PostgreSQL transaction that revalidates the reminder and atomically creates the in-app notification, marks the occurrence dispatched and completes the outbox event. Therefore a process interruption between preparation and SQL completion retries the same email request identity and still lets the existing in-app handler finish. Email preparation does not roll back the fee operation or the in-app handler's transaction.

The automatic request uses the existing contextual template renderer, managed provider/sender selection, immutable rendered delivery snapshots, delivery generation, pricing, allowance-first reservation, worker and COM-BE-44 reconciliation. The current fee reminder revalidation RPC runs before request preparation and again before managed execution, preventing execution after payment, cancellation, adjustment, rescheduling or other existing domain ineligibility. A stale or mismatched automatic reminder at execution is suppressed as `REQUEST_NOT_ELIGIBLE`, an existing COM-BE-44 pre-execution release reason; no attempt has started, so the reservation follows the existing non-billable reconciliation path.

## Safe worker scope and migration

Migration `20261228049000_com_be_45a_automatic_fee_reminder_email.sql` adds a private validator and extends the existing managed claim and attempt-start RPCs. The validator requires the automatic request key and source metadata to match a tenant-scoped `fees.installment_reminder_due` outbox event and a queued/dispatched fee occurrence with matching category, revision and interval. Manual request eligibility and reservation/provider/sender/fencing checks remain in the existing RPCs. The worker execution resolver also rechecks source identity, event policy, fee relevance, contact, consent, preference and entitlement.

This migration changes no stored request, delivery, notification or accounting history, adds no table/index, and does not change the producer, reminder schedule or stored event identity. It has been applied to the local database with `supabase migration up --local`; the database was not reset.

## Verification

- COM-BE-45A-V added `tests/com-be-45a-automatic-fee-email.integration.test.ts`, using local PostgreSQL persistence, an activated synthetic institute subscription, owner-authenticated settings/provider/sender/consent APIs, synthetic managed Resend verification, and mocked Resend transport. The scheduler created fee reminder occurrences and outbox events; the fee handler created in-app notifications and stable automatic requests. Recipient, rendered system template, non-simulated managed delivery, price snapshot, reservation, claim, accepted attempt, and settlement were read back from PostgreSQL.
- Included allowance case: one email unit was reserved and settled; no prepaid amount was consumed. Prepaid case: after allowance exhaustion, exactly `1,000,000` micro-paise was reserved and settled, matching its price snapshot. Both deliveries received mocked provider acceptance. An additional unfunded request persisted no reservation, remained unclaimable, and did not invoke provider transport.
- Idempotency evidence: two concurrent preparations of one occurrence returned the same request; replay after acceptance/settlement did not add recipient, delivery, reservation, notification, provider attempt, or settlement records. Crash recovery at intermediate persistence boundaries and concurrent processing of distinct events were not fault-injected.
- The dedicated positive PostgreSQL integration passes (1/1). COM-BE-30 fee reminders, communication settings, managed claim, reservation, accounting, and worker unit tests pass in the focused run. The existing COM-BE-09 manual request and COM-BE-12 simulated Resend integration tests still fail at their previously recorded request/delivery fixture expectations; they do not involve the new automatic fee fixture.
- `npm run lint`, `npm run typecheck`, and `npm run build` pass. Full `npm test`: 93/135 files passed, 42 failed; 421/477 tests passed, 55 failed, 1 skipped. Compared with the COM-BE-45A baseline (94/134 files, 423/476 tests passed, 40 failed files and 52 failed tests, 1 skipped), the suite added this passing integration test but has 2 fewer passing tests and 3 more failing tests. The two manual communication failures above remain; the rest of the broad-suite delta is not attributed without a clean controlled rerun. The earlier COM-BE-45 baseline was 92/134 files and 419/474 tests passed, 54 failed, 1 skipped.
- Remaining verification gaps: worker-time paid-installment suppression/release; event policy disable, consent revocation, preference disable, contact change, missing reservation, and invalid source identity on prepared automatic deliveries; recovery after request, delivery generation, and reservation; default-off and other-event rejection in this positive fixture; and cross-institute isolation for this path. COM-BE-30 separately verifies reminder revalidation and existing in-app behavior. The broader COM-BE-45A-V result remains partial until these are covered.
- No real Resend request, email, purchase, existing institute balance mutation, or database reset was performed. Production real dispatch remains hardcoded off.

## COM-BE-45B integration approach

The fee reminder positive workflow and allowance/prepaid settlement paths now have local PostgreSQL evidence. COM-BE-45B may build on the shared path after the negative worker-time eligibility, release, and interruption recovery gaps above are covered. For each proposed event, approve its policy and recipient scope, define authoritative source identity and current-domain revalidation, verify contact/consent/template context, and add only that event to the source-validated claim contract. Keep unknown events rejected and real dispatch disabled until separately authorized.
