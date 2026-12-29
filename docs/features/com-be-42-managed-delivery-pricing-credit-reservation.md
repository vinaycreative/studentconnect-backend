# COM-BE-42 — Managed Delivery Pricing & Credit Reservation Integration

## Status

**PARTIAL — implementation and isolated local accounting verification pass; complete request-to-database workflow verification remains blocked by unrelated existing communication integration failures.** No migration or database reset was required.

## Lifecycle implemented

For immediate non-simulated manual email requests, the committed request is followed by idempotent per-recipient managed Resend delivery generation. For generated and reused rows, the service checks tenant/channel/provider/ownership/simulation scope, recognizes active linked reservations, resolves the server-owned active `email` / `resend` / `managed` / `GLOBAL` / `standard` / `email_recipient` price, and sends one unit per recipient to `reserveCommunicationDeliveries()`.

The existing service resolves the institute calendar-month period, current entitlement and prepaid-credit eligibility, then calls `service_reserve_communication_usage_batch`. That PostgreSQL RPC locks institute accounting scope, processes the batch atomically, applies included allowance before prepaid credits, writes the immutable reservation/ledger entries, and snapshots price ID/version, exact INR micro-paise unit price, amount and reservation reference onto each delivery. Client estimates are never accepted as a price input. Email has no authoritative destination-country field in the current request contract, so supported email pricing falls back to `GLOBAL`.

## Failure, retry and transaction behavior

- Request creation, delivery generation and reservation are separate commits; no cross-step atomicity is claimed.
- Price, entitlement, usage-period or funding failure leaves already-generated deliveries queued and unreserved. The response and persisted email provider summary report `blocked` with a safe reason; delivery list/detail returns `accounting_reservation_status: "unreserved"`.
- The independent in-app outbox path remains intact when external preparation is blocked.
- Replaying the same idempotent request reuses delivery rows. Active reservations are reused. The batch RPC's institute advisory lock and unique delivery reservation constraint prevent duplicate reservation under concurrency.
- If a process stops before reservation, the next request retry regenerates/reuses rows and attempts reservation. If it stops after reservation but before persisting the request summary, retry detects the reservation and repairs the summary.
- Reservation failures do not make rows executable. Real provider execution remains disabled by the simulated-only worker and existing billing guard, including after successful reservation.

## Local test fixture correction

Communication integration helpers no longer call the legacy `/setup` endpoint after `/activate`; DEC-2026-061 makes first institute setup part of activation and the extra call returns `INSTITUTE_SETUP_ALREADY_COMPLETED`. No production setup validation was changed. The disposable local Supabase instance was started without resetting it.

## Verification evidence

| Check | Result |
| --- | --- |
| COM-BE-17 batch rollback, allowance reservation, snapshot persistence and concurrent duplicate reservation | PASS — local PostgreSQL integration test, synthetic `is_test=true` price and allowance; no production credit balance used |
| Accounting/pricing/request/delivery focused tests | PASS — 4 files, 17 tests |
| Unit suite | PASS — 64 files, 338 tests |
| Typecheck, lint and production build | PASS |
| Full backend suite | PARTIAL/FAIL — 89 files passed, 43 failed; 407 tests passed, 60 failed, 1 skipped |
| Communication integration failures in the full run | PARTIAL — the activation setup 409 is removed. Five existing suites still fail: delivery/email/SMS generation fixtures lack current eligible contact/consent state; the request template fixture lacks server-authoritative `course_name`; and worker tests claim unrelated pre-existing pending outbox events. The new COM-BE-42 PostgreSQL reservation test passes. |
| Real provider request or email dispatch | NOT RUN — provider execution remains disabled |

## Remaining work for COM-BE-43 and later

COM-BE-43 must keep provider-aware worker execution behind explicit activation gates and verify a valid active reservation before any provider adapter call. COM-BE-44 still owns evidence-based settlement, release and uncertain holds. Provider billability policy, excess-charge policy, and scheduled email/attachments remain unresolved or out of scope. No Resend settlement/billability mapping or real provider execution was added here.
