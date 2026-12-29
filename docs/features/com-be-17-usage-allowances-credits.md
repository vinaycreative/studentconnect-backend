# COM-BE-17 — Usage Allowances & Credit Accounting

- **Status:** Implementation in progress; local schema and core read/accounting RPCs applied
- **Branch:** `feat/com-be-17-usage-allowances-credits`

## Goal & scope

Add monthly channel usage periods, immutable managed-credit ledger, idempotent reservation/settlement/release contracts, accounting reads, balance-aware estimates and reconciliation. Reuse COM-BE-16 entitlements/prices and current delivery/provider event records. No Razorpay workflow, production dispatch, frontend, or domain producer work.

## Accounting rules

- Calendar-month periods use the institute's IANA timezone and persist that timezone/boundary snapshot. A timezone or numeric allowance change during an already-created period fails closed for new reservations until an approved transition rule exists; existing history is never rewritten.
- Each managed channel has a separate included allowance. A missing allowance entitlement means zero; an enabled limit with a null value means unlimited. Allowance reservations precede prepaid credits.
- Credit is shared across managed external channels, INR micro-paise, with available/reserved balances derived from immutable ledger deltas under an institute advisory lock. Test-scope entries are separate from production-scope entries.
- Billing evidence is explicit. Uncertain outcomes retain holds. Provider status alone does not establish billability. Settlement above reserved units is rejected pending an approved excess-charge policy.
- Institute-owned providers and in-app notifications do not reserve managed allowance or credit. Real provider execution and payments remain disabled.

## APIs

- `GET /v1/institutes/:instituteId/communication/usage` — current or historical monthly channel counters.
- `GET /v1/institutes/:instituteId/communication/credits/balance` — derived available/reserved balance in exact decimal strings.
- `GET /v1/institutes/:instituteId/communication/credits/ledger` — authorized paginated immutable entries.
- `GET /v1/platform/communication/accounting/:instituteId` — internal inspection and reconciliation snapshot, no balance replacement or adjustment API.
- Existing cost estimate remains read-only and includes actual current period counters and scoped credit balance.

## Acceptance & verification

| ID | Result | Evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Timezone-aware monthly periods and channel allowance counters | Applied SQL resolver; IANA boundary integration test | Partial |
| AC-02 | Immutable credit ledger and exact derived balances | Applied append-only ledger schema and reconciliation RPC | Partial |
| AC-03 | Atomic allowance-first individual/bulk reservations | COM-BE-42 wires managed Resend email to authoritative price resolution and the locked batch RPC; local test-scope rollback and concurrent idempotency integration test passes | Implemented for immediate managed email |
| AC-04 | Idempotent settlement, release, uncertainty and reconciliation | Applied settlement RPC; webhook hook handles explicit `billable` evidence | Partial |
| AC-05 | Tenant-authorized usage, balance, ledger and estimate APIs | Read APIs and estimate integration implemented; route integration verification pending | Partial |
| AC-06 | Existing dispatch guard and core operations remain safe | Regression suite | Pending |
| AC-07 | Documentation/state synchronized | Docs review | Pending |

## Handoff and unresolved decisions

Provider-specific billability rules are not approved for Resend or MSG91, and provider cost evidence is not the institute selling price. Their reservations remain unresolved without explicit evidence. Mid-period entitlement changes and institute timezone changes have no product policy; the implementation preserves the period snapshot and rejects new reservations when the numeric allowance changes. Settlement above the reserved estimate has no approved funding exception and is rejected. Razorpay verification, purchase persistence, tax/refunds/invoices and production enablement remain COM-BE-18 or commercial-policy work.

COM-BE-42 connects immediate managed Resend email preparation to price resolution and the atomic reservation orchestrator. COM-BE-44 connects accepted attempt and verified Resend event evidence to the existing idempotent resolver; documented terminal rejection and pre-execution ineligibility can release only when no accepted or unresolved attempt exists. `email.sent` is the acceptance boundary; delivered, delayed, bounced and complained events cannot add or reverse a charge. Unknown outcomes retain the reservation indefinitely until authoritative evidence; retryable rejection reuses it. Local PostgreSQL coverage uses `is_test=true` synthetic fixtures without production credit funding. Real external execution remains disabled.
