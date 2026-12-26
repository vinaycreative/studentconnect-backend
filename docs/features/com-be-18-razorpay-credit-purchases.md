# COM-BE-18 — Razorpay Communication Credit Purchases

- **Status:** In progress
- **Branch:** `feat/com-be-18-razorpay-credit-purchases`

## Goal and scope

Provide institute authorized, one-time INR communication credit purchases through server-created Razorpay orders. Credit funding occurs only after authoritative captured-payment verification and commits atomically with one immutable ledger entry. Student fee and platform subscription payments remain separate.

The implementation is disabled by default. Tax is represented only when a complete operator-supplied tax rate and policy version are configured; no default tax rate or customer-facing gateway fee is assumed. Purchase minimum and maximum are also required configuration. Refund and dispute events are retained for authorized review; no automatic ledger reversal or refund is performed.

## Contracts

- `POST /v1/institutes/:instituteId/communication/credits/purchases` requires institute-wide access, `communication.credits.purchase`, active subscription and effective prepaid-credit entitlement. It requires `Idempotency-Key` and `credit_amount_micro_paise` as a decimal string.
- `GET /v1/institutes/:instituteId/communication/credits/purchases` and `GET .../:purchaseId` require `communication.credits.read`.
- `POST .../:purchaseId/verify` verifies the Checkout HMAC against the server-stored order, fetches authoritative payment data and funds only captured INR payments matching the purchase.
- `POST .../:purchaseId/reconcile` performs one provider lookup per claimed attempt, with a database enforced maximum of five attempts before financial review; it does not poll or create a new order.
- `POST /v1/webhooks/payments/razorpay` verifies `X-Razorpay-Signature` against the exact raw body, uses `X-Razorpay-Event-Id` for durable deduplication and acknowledges only after database persistence.
- Razorpay credentials are server-only. Only the public key ID is returned to the CRM.

## Data and reliability

Migrations `20261227100000`–`20261227100003` create purchase and provider payment-event records, add tenant-safe purchase linkage to the ledger, and add service-only RPCs for purchase initialization, order-creation claiming, bounded reconciliation, order attachment, payment-event ingestion/acknowledgment, refund/dispute evidence, and atomic captured-payment funding. Funding takes the existing institute financial advisory lock, inserts one ledger entry per purchase, records the purchase completion and enqueues the existing purchase-confirmed outbox event in one transaction. Reuse of a Razorpay event ID with conflicting content is rejected.

Provider calls happen outside database transactions. Idempotent purchase creation and order-creation claiming prevent concurrent requests from creating multiple orders for one purchase. An ambiguous provider result moves the purchase to reconciliation; the same request cannot blindly charge again. Checkout verification and webhook processing converge on the same funding RPC. External payment processing is not claimed to be exactly once; internal ledger funding is database-idempotent.

### Known dependency gap

COM-BE-17 remains incomplete: reservation wiring into delivery generation and full rollback/concurrency tests are outstanding. COM-BE-25 regenerated `src/types/supabase.ts` from the local schema, refreshing relationship metadata for the existing purchase/payment/ledger types. This does not close the BE-17 delivery reservation work.

## Verification

- [x] Static typecheck, lint and build pass.
- [x] Focused purchase, accounting, outbox, webhook and worker regression tests pass (29 tests across seven files).
- [x] Local migration applied without reset.
- [ ] Full Milestone 06 regression suite and final docs/state review.
- [x] Database types regenerated from local schema in COM-BE-25; nullable RPC arguments are annotated to match SQL behavior.
- [ ] Clean isolated purchase/payment/ledger PostgreSQL integration verification remains outstanding.

## Official Razorpay references

- [Razorpay Standard Checkout integration steps](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps)
- [Razorpay webhooks](https://razorpay.com/docs/webhooks)
- [Razorpay Orders API](https://razorpay.com/docs/api/orders)
- [Razorpay fetch payments for an order](https://razorpay.com/docs/api/payments/fetch-payments-orders)
- [Razorpay refund events](https://razorpay.com/docs/webhooks/refunds)
- [Razorpay dispute events](https://razorpay.com/docs/webhooks/disputes)
