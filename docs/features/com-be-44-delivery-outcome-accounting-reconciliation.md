# COM-BE-44 — Delivery Outcome & Accounting Reconciliation

- **Status:** Complete (automated regression partial)
- **Branch:** `feat/com-be-44-delivery-accounting-reconciliation`

## Goal & scope

Connect managed Resend email outcomes to existing COM-BE-17 reservation settlement and release. Keep provider acceptance distinct from inbox delivery and keep real dispatch disabled.

## Decisions and implementation

- One accepted logical recipient delivery settles one email unit; allowance is consumed before eligible reserved credits. Institute-owned, in-app, authentication email and simulation behavior remain outside production managed Resend accounting.
- `email.sent` is acceptance evidence. `delivered`, `delivery_delayed`, `bounced` and `complained` are accepted-message evidence. `failed` and `suppressed` alone are not acceptance evidence. Later bounce/complaint cannot reverse a settlement.
- Retryable failures retain the same reservation. Unknown outcomes remain held. Terminal API rejection is releasable only for Resend 400/401/403/422 or explicit daily/monthly quota rejection and only when there is no accepted or unresolved attempt.
- Cancellation, recipient ineligibility, revoked consent, contact changes, policy/entitlement/provider/sender ineligibility can release only before any attempt and after the delivery reaches a terminal state.
- The attempt completion transaction enqueues a shared outbox event for accepted, delivered, permanent failure and configuration failure. The event handler uses durable attempt evidence and does not repeat provider I/O. Verified Resend webhook reconciliation uses provider config, message and recipient matching; a Resend tag supplies a recovery correlation UUID if the worker response was not persisted.
- Migration `20261228048000` adds the evidence-validated accounting RPC, webhook tag correlation helper, and transactional attempt-completion outbox enqueue. Existing COM-BE-17 ledger and reservation resolver remain authoritative.

## Acceptance criteria & verification

| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Resend request carries a delivery correlation tag and normalizer persists only its safe UUID | Adapter and webhook unit tests | PASS |
| AC-02 | Durable accepted attempt settles once using allowance-first COM-BE-17 logic | Isolated local PostgreSQL integration test; concurrent duplicate calls | PASS |
| AC-03 | Pre-execution cancellation release and stale-attempt uncertainty are durable and retain/return reservation correctly | Isolated local PostgreSQL integration test verifies outbox and reservation state | PASS; terminal API rejection lacks a dedicated assertion |
| AC-04 | Verified webhook can reconcile accepted evidence without cross-tenant mutation | Normalization/signature unit coverage; exact SQL validation reviewed; no end-to-end signed webhook accounting test | PARTIAL |
| AC-05 | Real dispatch gate remains hardcoded off | `delivery/config.ts` inspection; all Resend tests inject mocked transport | PASS |

## Verification

- Migration `20261228048000` applied to the existing local Supabase database without reset. `supabase db lint --local --fail-on error` exits successfully; existing warnings are in unrelated functions.
- Focused tests: 4 files / 13 tests pass, including local PostgreSQL settlement, duplicate settlement, allowance consumption, pre-execution release, uncertain hold, and transactional outbox persistence.
- All communication tests: 26 files pass, 4 fail in existing delivery/request fixture paths (`communication-deliveries`, `communication-email-resend`, `communication-requests`, and `communication-sms-msg91`); 128/132 tests pass.
- Lint, typecheck and production build pass.
- Full `npm test`: 91/134 files pass; 418/474 tests pass, 55 fail, 1 skipped. This matches the COM-BE-43A baseline. The failures include HTTP 409 setup fixture conflicts and the four delivery/request integration generation failures above; the COM-BE-44 accounting test passes.
- No real Resend request, email, purchase, production finance mutation or database reset occurred. Authenticated live Resend delivery was not performed because the production gate remains hardcoded off.

## Safety and limitations

No Resend request, real email, purchase, production balance mutation or database reset was performed. Resend webhook event ordering can leave a reservation held until accepted evidence is processed; there is no automatic timeout resolution. End-to-end signed webhook accounting reconciliation and terminal API-rejection regression coverage remain appropriate follow-up verification. The production dispatch gate remains hardcoded off.
