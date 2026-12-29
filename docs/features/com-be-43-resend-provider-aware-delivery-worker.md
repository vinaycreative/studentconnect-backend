# COM-BE-43A — Complete Resend Worker Execution & Safe Delivery Claim Integration

## Status

**PASS for the gated worker path. Real provider dispatch remains disabled by default.** The internal worker can claim only fully reserved, immediate manual managed Resend email deliveries when its explicit runtime gate is enabled. It revalidates current eligibility and provider/sender configuration before an atomic reservation and lease check starts an attempt. Tests use an injected Resend transport; no real provider request was made.

## Implementation

- Migration `20261228047000_com_be_43a_safe_resend_claims.sql` adds a scope-aware claim RPC with `simulated` and `managed_resend_email` scopes. The managed scope filters before applying the batch limit and requires an immediate `individual`/`bulk` request, eligible request recipient, active remotely verified managed Resend config, assigned active remotely verified sender, and exact non-test active reservation/price snapshots. Claims retain bounded batches, `FOR UPDATE SKIP LOCKED`, leases and fencing tokens.
- The legacy boolean claim RPC retains its signature and now accepts simulated-only work; `p_only_simulated=false` fails closed with `UNRESTRICTED_REAL_DELIVERY_CLAIM_DISABLED`.
- Worker revalidation checks current manual request state, contact hash and destination, current settings/policy/preferences and consent, email entitlement, exact provider/sender assignment, sender domain, and encrypted credential validity. Credentials are decrypted after provider and sender scope checks.
- `service_start_managed_resend_delivery_attempt` locks request, reservation and delivery in that order, then verifies the active lease/fence and accounting/provider/sender snapshots before writing the durable started attempt. Provider I/O occurs after the transaction and completion remains lease/fence protected.
- Test-only worker repositories scope shared outbox claims/recovery to event IDs; delivery integration workers scope lease recovery and claims to their fixture institute.
- The production config in `delivery/config.ts` hardcodes `realDispatchEnabled: false`. COM-BE-44 settlement/release and evidence reconciliation are still required before any activation decision.

## Migration safety and rollback

The migration is additive apart from the fail-closed replacement of the legacy claim function. It creates no delivery/request/reservation columns and does not update historical records. Existing COM-BE-17 reservations and price snapshots are read as-is. Rollback must keep the legacy claim simulated-only; do not restore its former unrestricted real-delivery mode. If application code is rolled back, it must call the legacy RPC with `p_only_simulated=true` until a replacement safe claim path is deployed. The scoped functions can be retired later by a forward migration after their callers are removed.

## Verification

- Unit: 65 files, 342 tests passed.
- COM-BE-43A live local PostgreSQL claim tests: 2/2 passed, including blocked-row exclusion, mocked Resend acceptance, concurrent `SKIP LOCKED` claims, atomic attempt start and legacy unrestricted-claim rejection.
- COM-BE-02 worker integration: 6/6 passed.
- Lint, typecheck and production build passed.
- Wider focused communication integration run: 2 files / 8 tests passed; COM-BE-11/12/13 delivery-generation fixtures failed before worker assertions (3 failures, zero generated rows).
- Full `npm test`: 91/134 files passed, 43 failed; 418/474 tests passed, 55 failed, 1 skipped. Most failures are existing institute setup fixture conflicts (HTTP 409); reminder expectation and delivery-generation fixture failures also remain. The COM-BE-43A claim tests passed in the full run.
- No local database reset, real email, remote migration, production mutation or Git operation was performed.
